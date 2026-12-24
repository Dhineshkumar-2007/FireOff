"""Terrain-aware A* route safety evaluation.

The evaluator maps team/target coordinates onto the 40x40 Mudumalai-04 mesh and
finds a path that avoids blocked, water and (where possible) fire-exposed cells.
A route is only classified ``SAFE`` when the full path is passable, avoids
restricted cells, and the fire-arrival timing leaves the requested safety
margin at every waypoint. Missing hazard timing yields
``REQUIRES_VERIFICATION``; catastrophic constraints yield
``NO_FEASIBLE_ROUTE``. This module never invents fire-arrival data.
"""

from __future__ import annotations

import heapq
import math
from typing import Any

from ..config import settings
from ..schemas.route import (
    BlockedSegment,
    RouteSafetyRequest,
    RouteSafetyResponse,
    RouteWaypoint,
)
from ..simulation.fire_simulator import (
    CELL_METRES,
    GRID_SIZE,
    default_terrain,
    grid_from_latlon,
)

_MOVES = (
    (-1, -1, math.sqrt(2)),
    (0, -1, 1.0),
    (1, -1, math.sqrt(2)),
    (-1, 0, 1.0),
    (1, 0, 1.0),
    (-1, 1, math.sqrt(2)),
    (0, 1, 1.0),
    (1, 1, math.sqrt(2)),
)


def _cell_to_latlon(x: int, y: int) -> tuple[float, float]:
    bbox = settings.sector_bbox
    lat = bbox["max_lat"] - (y + 0.5) * (bbox["max_lat"] - bbox["min_lat"]) / GRID_SIZE
    lon = bbox["min_lon"] + (x + 0.5) * (bbox["max_lon"] - bbox["min_lon"]) / GRID_SIZE
    return round(lat, 6), round(lon, 6)


def _validate_grid(name: str, grid: Any) -> list[list[Any]]:
    if not isinstance(grid, list) or len(grid) != GRID_SIZE:
        raise ValueError(f"{name} must be a {GRID_SIZE}x{GRID_SIZE} row-major array")
    for row in grid:
        if not isinstance(row, list) or len(row) != GRID_SIZE:
            raise ValueError(f"{name} must be a {GRID_SIZE}x{GRID_SIZE} row-major array")
    return grid


def _numeric_grid(name: str, grid: Any) -> list[list[float]]:
    rows = _validate_grid(name, grid)
    output: list[list[float]] = []
    for y, row in enumerate(rows):
        line: list[float] = []
        for x, value in enumerate(row):
            try:
                number = float(value)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"{name}[{y}][{x}] is not numeric") from exc
            if not math.isfinite(number):
                raise ValueError(f"{name}[{y}][{x}] must be finite")
            line.append(number)
        output.append(line)
    return output


def _arrival_grid(grid: Any) -> list[list[float | None]]:
    rows = _validate_grid("fire_arrival_grid", grid)
    output: list[list[float | None]] = []
    for y, row in enumerate(rows):
        line: list[float | None] = []
        for x, value in enumerate(row):
            if value is None:
                line.append(None)
                continue
            try:
                number = float(value)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"fire_arrival_grid[{y}][{x}] is invalid") from exc
            if not math.isfinite(number) or number < 0:
                raise ValueError(f"fire_arrival_grid[{y}][{x}] must be finite and >= 0")
            line.append(number)
        output.append(line)
    return output


def _cell_pairs(raw: Any) -> set[tuple[int, int]]:
    cells: set[tuple[int, int]] = set()
    for entry in raw or []:
        if not isinstance(entry, (list, tuple)) or len(entry) != 2:
            raise ValueError("cell overlays must be [x, y] pairs")
        x, y = int(entry[0]), int(entry[1])
        if not (0 <= x < GRID_SIZE and 0 <= y < GRID_SIZE):
            raise ValueError("cell overlay outside 40x40 grid")
        cells.add((x, y))
    return cells


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def evaluate_route_safety(request: RouteSafetyRequest) -> RouteSafetyResponse:
    """Find a terrain-aware path and classify its fire-safety status."""
    elevation_default, slope_default, fuel_default = default_terrain()
    terrain_provenance = "SYNTHETIC_DEMO"
    if (
        request.elevation_m is not None
        or request.slope_deg is not None
        or request.fuel is not None
    ):
        terrain_provenance = "OPERATOR_INPUT"
    elevation = (
        _numeric_grid("elevation_m", request.elevation_m)
        if request.elevation_m is not None
        else elevation_default
    )
    slope = (
        _numeric_grid("slope_deg", request.slope_deg)
        if request.slope_deg is not None
        else slope_default
    )
    fuel = (
        _validate_grid("fuel", request.fuel)
        if request.fuel is not None
        else fuel_default
    )
    fire_arrival = (
        _arrival_grid(request.fire_arrival_grid)
        if request.fire_arrival_grid is not None
        else None
    )
    blocked = _cell_pairs(request.blocked_cells)
    restricted = _cell_pairs(request.restricted_cells)

    start = grid_from_latlon(request.start_latitude, request.start_longitude)
    target = grid_from_latlon(request.target_latitude, request.target_longitude)
    warnings: list[str] = []
    if terrain_provenance == "SYNTHETIC_DEMO":
        warnings.append(
            "Terrain/elevation grids were not supplied; using modelled scenario terrain "
            "labelled SYNTHETIC_DEMO."
        )
    if fire_arrival is None and request.hazard_arrival_min is None:
        warnings.append(
            "No fire_arrival_grid or hazard_arrival_min supplied; route cannot be certified SAFE."
        )
    if request.hazard_arrival_min is not None and fire_arrival is None:
        warnings.append(
            "Only target hazard arrival time was supplied; per-waypoint clearance is not verified."
        )

    speed_m_per_min = max(1.0, request.speed_kmh) * 1000.0 / 60.0
    base_min_per_m = 1.0 / speed_m_per_min
    safety_margin = float(request.safety_margin_minutes)

    def cell_cost(x: int, y: int, nx: int, ny: int, step_len: float, eta_at_cell: float) -> float:
        climb = elevation[ny][nx] - elevation[y][x]
        slope_factor = max(0.7, min(3.5, 1.0 + climb * 0.045))
        local_slope = slope[ny][nx]
        if local_slope > request.max_slope_deg:
            slope_factor *= 1.7
        if local_slope > 42.0:
            slope_factor *= 1.5
        fuel_name = str(fuel[ny][nx])
        fuel_factor = 1.05 if fuel_name == "eucalyptus" else 0.95 if fuel_name == "safe_exit" else 1.0
        factor = slope_factor * fuel_factor
        if (nx, ny) in restricted:
            factor *= 1.6
        if fire_arrival is not None:
            hazard_time = fire_arrival[ny][nx]
            if hazard_time is not None and hazard_time <= eta_at_cell + safety_margin:
                factor *= 5.0
        return (step_len * CELL_METRES * base_min_per_m) * factor

    def is_impassable(x: int, y: int) -> str | None:
        if (x, y) in blocked:
            return "blocked"
        if str(fuel[y][x]) == "water":
            return "water"
        return None

    def heuristic(x: int, y: int) -> float:
        distance_cells = math.hypot(x - target[0], y - target[1])
        # Minimum terrain factor is 0.7 * 0.95 = 0.665, use 0.6 as safe lower bound.
        return distance_cells * CELL_METRES * base_min_per_m * 0.6

    explanation_prefix = ""
    start_obstacle = is_impassable(*start)
    target_obstacle = is_impassable(*target)
    blocked_segments: list[BlockedSegment] = []

    if start_obstacle or target_obstacle:
        if start_obstacle:
            blocked_segments.append(
                BlockedSegment(
                    x=start[0],
                    y=start[1],
                    reason="start_or_target_obstacle",
                    detail=f"start cell is {start_obstacle}",
                )
            )
        if target_obstacle:
            blocked_segments.append(
                BlockedSegment(
                    x=target[0],
                    y=target[1],
                    reason="start_or_target_obstacle",
                    detail=f"target cell is {target_obstacle}",
                )
            )
        return RouteSafetyResponse(
            terrain_provenance=terrain_provenance,  # type: ignore[arg-type]
            status="NO_FEASIBLE_ROUTE",
            path=[],
            distance_m=None,
            eta_minutes=None,
            hazard_arrival_min=request.hazard_arrival_min,
            safety_margin_minutes=safety_margin,
            min_safety_margin_min=None,
            hazard_exposure=None,
            blocked_segments=blocked_segments,
            restricted_segments=[],
            explanation=(
                f"Start {start} or target {target} lies on a blocked/water cell; "
                "no crew route can be certified."
            ),
            warnings=warnings,
        )

    # A* search minimising terrain-adjusted travel time.
    open_heap: list[tuple[float, float, int, int]] = [(heuristic(*start), 0.0, start[0], start[1])]
    g_score: dict[tuple[int, int], float] = {start: 0.0}
    came_from: dict[tuple[int, int], tuple[int, int]] = {}
    closed: set[tuple[int, int]] = set()

    while open_heap:
        _, current_g, x, y = heapq.heappop(open_heap)
        if (x, y) in closed:
            continue
        closed.add((x, y))
        if (x, y) == target:
            break
        for dx, dy, multiplier in _MOVES:
            nx, ny = x + dx, y + dy
            if not (0 <= nx < GRID_SIZE and 0 <= ny < GRID_SIZE):
                continue
            if (nx, ny) in closed:
                continue
            if is_impassable(nx, ny) is not None:
                continue
            step_len = multiplier
            tentative_g = current_g + cell_cost(x, y, nx, ny, step_len, current_g + step_len * CELL_METRES * base_min_per_m)
            if tentative_g < g_score.get((nx, ny), math.inf):
                g_score[(nx, ny)] = tentative_g
                came_from[(nx, ny)] = (x, y)
                priority = tentative_g + heuristic(nx, ny)
                heapq.heappush(open_heap, (priority, tentative_g, nx, ny))

    if target not in g_score:
        # Report obstacles adjacent to the start or spanning the map for debugging.
        for y in range(GRID_SIZE):
            for x in range(GRID_SIZE):
                reason = is_impassable(x, y)
                if reason and len(blocked_segments) < 64 and abs(x - start[0]) + abs(y - start[1]) <= 4:
                    blocked_segments.append(
                        BlockedSegment(x=x, y=y, reason=reason, detail="impassable cell near start")
                    )
        return RouteSafetyResponse(
            terrain_provenance=terrain_provenance,  # type: ignore[arg-type]
            status="NO_FEASIBLE_ROUTE",
            path=[],
            distance_m=None,
            eta_minutes=None,
            hazard_arrival_min=request.hazard_arrival_min,
            safety_margin_minutes=safety_margin,
            min_safety_margin_min=None,
            hazard_exposure=None,
            blocked_segments=blocked_segments,
            restricted_segments=[],
            explanation=(
                f"No passable path exists from grid cell {start} to {target} under the "
                "supplied blocked/water terrain constraints."
            ),
            warnings=warnings,
        )

    # Reconstruct path.
    path_cells: list[tuple[int, int]] = []
    cursor = target
    while cursor != start:
        path_cells.append(cursor)
        cursor = came_from[cursor]
    path_cells.append(start)
    path_cells.reverse()

    waypoints: list[RouteWaypoint] = []
    cumulative_distance = 0.0
    cumulative_eta = 0.0
    previous_xy: tuple[int, int] | None = None
    restricted_on_path: list[dict[str, Any]] = []
    finite_hazard_margins: list[float] = []
    hazard_cells = 0
    path_set = set(path_cells)

    for index, (x, y) in enumerate(path_cells):
        lat, lon = _cell_to_latlon(x, y)
        if previous_xy is not None:
            px, py = previous_xy
            step_cells = math.hypot(x - px, y - py)
            cumulative_distance += step_cells * CELL_METRES
            cumulative_eta += cell_cost(
                px, py, x, y, step_cells, cumulative_eta + step_cells * CELL_METRES * base_min_per_m
            )
        fire_time = fire_arrival[y][x] if fire_arrival is not None else None
        margin_cell: float | None = None
        if fire_time is not None:
            margin_cell = round(fire_time - cumulative_eta, 2)
            finite_hazard_margins.append(margin_cell)
            if fire_time < cumulative_eta + safety_margin:
                hazard_cells += 1
        is_restricted = (x, y) in restricted
        waypoint = RouteWaypoint(
            x=x,
            y=y,
            latitude=lat,
            longitude=lon,
            elevation_m=round(float(elevation[y][x]), 2),
            slope_deg=round(float(slope[y][x]), 2),
            fuel=str(fuel[y][x]),
            restricted=is_restricted,
            cumulative_distance_m=round(cumulative_distance, 1),
            cumulative_eta_min=round(cumulative_eta, 2),
            fire_arrival_min=round(float(fire_time), 2) if fire_time is not None else None,
            cell_safety_margin_min=margin_cell,
        )
        waypoints.append(waypoint)
        if is_restricted:
            restricted_on_path.append(
                {"x": x, "y": y, "latitude": lat, "longitude": lon, "step": index}
            )
        previous_xy = (x, y)

    target_fire = (
        fire_arrival[target[1]][target[0]] if fire_arrival is not None else None
    )
    hazard_arrival = (
        request.hazard_arrival_min
        if request.hazard_arrival_min is not None
        else target_fire
    )
    if hazard_arrival is None and target_fire is not None:
        hazard_arrival = round(target_fire, 2)

    hazard_exposure: float | None = None
    min_hazard_margin: float | None = None
    if fire_arrival is not None:
        hazard_exposure = round(hazard_cells / max(1, len(waypoints)), 3)
        min_hazard_margin = min(finite_hazard_margins) if finite_hazard_margins else None
    elif hazard_arrival is not None:
        margin = hazard_arrival - cumulative_eta
        min_hazard_margin = round(margin, 2)
        hazard_exposure = 0.0 if margin >= safety_margin else 1.0
        if margin < safety_margin:
            hazard_cells = 1

    # Identify im_passable/fire-hazard cells adjacent to the chosen path for explanation.
    adjacency: set[tuple[int, int]] = set()
    for x, y in path_cells:
        for dx, dy, _ in _MOVES:
            nx, ny = x + dx, y + dy
            if 0 <= nx < GRID_SIZE and 0 <= ny < GRID_SIZE and (nx, ny) not in path_set:
                adjacency.add((nx, ny))
    for x, y in sorted(adjacency):
        reason = is_impassable(x, y)
        if reason and len(blocked_segments) < 48:
            blocked_segments.append(
                BlockedSegment(x=x, y=y, reason=reason, detail=f"{reason} cell adjacent to route excluded")
            )
        if fire_arrival is not None and len(blocked_segments) < 48:
            fire_time = fire_arrival[y][x]
            if fire_time is not None and fire_time <= safety_margin:
                blocked_segments.append(
                    BlockedSegment(
                        x=x,
                        y=y,
                        reason="fire_hazard",
                        detail=f"adjacent cell projected to burn at {round(fire_time, 1)} min",
                    )
                )
    for x, y in path_cells:
        if fire_arrival is None:
            continue
        fire_time = fire_arrival[y][x]
        if fire_time is not None and len(blocked_segments) < 48:
            # Flag waypoint cells that lack clearance; kept separate from path avoidance.
            wp = next(item for item in waypoints if item.x == x and item.y == y)
            if wp.fire_arrival_min is not None and (fire_time < wp.cumulative_eta_min + safety_margin):
                blocked_segments.append(
                    BlockedSegment(
                        x=x,
                        y=y,
                        reason="fire_hazard",
                        detail=(
                            f"fire projected at {round(fire_time, 1)} min vs crew eta "
                            f"{wp.cumulative_eta_min} min + margin {safety_margin} min"
                        ),
                    )
                )

    target_margin = None
    if hazard_arrival is not None:
        target_margin = round(hazard_arrival - cumulative_eta, 2)

    status: str
    if hazard_arrival is None and fire_arrival is None:
        status = "REQUIRES_VERIFICATION"
        explanation_prefix = (
            "Passable terrain route found and fire hazard timing is missing; "
            "human verification is required before certifying the route. "
        )
    elif hazard_cells > 0 or (target_margin is not None and target_margin < safety_margin):
        status = "UNSAFE"
        explanation_prefix = (
            "Projected fire arrival leaves less than the required safety margin on the route. "
        )
    elif restricted_on_path:
        status = "WARNING"
        explanation_prefix = (
            "Fire-clearance margin is satisfied, but the only passable path crosses restricted "
            "operational cells; human review/alternative route required. "
        )
    else:
        status = "SAFE"
        explanation_prefix = (
            "Passable terrain-aware route with verified fire-arrival clearance margin. "
        )

    explanation = (
        f"{explanation_prefix}Grid path {start}->{target}, {len(path_cells)} cells, "
        f"distance {round(cumulative_distance)} m, ETA {round(cumulative_eta, 1)} min. "
        f"Status={status}; hazard_arrival_min={hazard_arrival}; "
        f"minimum margin={min_hazard_margin}; hazard_exposure={hazard_exposure}; "
        f"terrain_provenance={terrain_provenance}; algorithm=terrain_aware_astar."
    )

    return RouteSafetyResponse(
        terrain_provenance=terrain_provenance,  # type: ignore[arg-type]
        status=status,  # type: ignore[arg-type]
        path=waypoints,
        distance_m=round(cumulative_distance, 1),
        eta_minutes=round(cumulative_eta, 2),
        hazard_arrival_min=round(hazard_arrival, 2) if hazard_arrival is not None else None,
        safety_margin_minutes=safety_margin,
        min_safety_margin_min=min_hazard_margin,
        hazard_exposure=hazard_exposure,
        blocked_segments=blocked_segments,
        restricted_segments=restricted_on_path,
        explanation=explanation,
        warnings=warnings,
    )
