"""Deterministic ranger/task allocation with safety constraints.

Numerical optimization uses SciPy's Hungarian algorithm. No LLM is used.
Unsafe, unknown or unverified routes are never allocated. A nearest-team
baseline is always computed alongside the constrained optimum so the safety
and coverage trade-off is explicit.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy.optimize import linear_sum_assignment

from ..schemas.resource import (
    Allocation,
    OptimizationRequest,
    OptimizationResponse,
    Task,
    Team,
)
from ..schemas.route import RouteSafetyRequest
from .route_safety import evaluate_route_safety

FORBIDDEN_COST = 1_000_000.0
DUMMY_COST = 10_000.0
VERIFICATION_REASONS = {
    "route_safety_unknown",
    "hazard_arrival_time_missing",
    "route_requires_verification",
    "route_warning_requires_review",
}
UNSAFE_REASONS = {
    "route_classified_unsafe",
    "route_unsafe_fire_margin",
    "route_no_feasible_path",
}


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def _coordinates(item: Any) -> tuple[float | None, float | None]:
    lat, lon = item.latitude, item.longitude
    if lat is not None and lon is not None:
        return lat, lon
    if item.cell_x is not None and item.cell_y is not None:
        from ..config import settings

        bbox = settings.sector_bbox
        grid_size = float(settings.grid_size)
        lat_span = bbox["max_lat"] - bbox["min_lat"]
        lon_span = bbox["max_lon"] - bbox["min_lon"]
        return (
            bbox["max_lat"] - (item.cell_y + 0.5) * (lat_span / grid_size),
            bbox["min_lon"] + (item.cell_x + 0.5) * (lon_span / grid_size),
        )
    return None, None


def _hazard_minutes(task: Task) -> float | None:
    raw_hazard = (task.model_extra or {}).get("hazard_arrival_min")
    if raw_hazard is None:
        return None
    try:
        value = float(raw_hazard)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def _route_is_safe(
    route_status: str, hazard_arrival_min: float | None, margin: float
) -> tuple[bool, str]:
    if route_status == "UNSAFE":
        return False, "route_classified_unsafe"
    if route_status == "UNKNOWN":
        return False, "route_safety_unknown"
    if hazard_arrival_min is None:
        # Without fire-arrival timing even a SAFE-labelled route is unverified.
        return False, "hazard_arrival_time_missing"
    if hazard_arrival_min - margin <= 0:
        return False, "insufficient_safety_margin"
    return True, "time_aware_check_ok"


def _routing_route(
    team: Team,
    task: Task,
    team_lat: float,
    team_lon: float,
    task_lat: float,
    task_lon: float,
    request: OptimizationRequest,
) -> tuple[bool, str, dict[str, Any] | None, float | None, float | None]:
    """Evaluate a terrain-aware route for one team/task pair when configured."""
    routing = request.routing or {}
    try:
        route_request = RouteSafetyRequest(
            start_latitude=team_lat,
            start_longitude=team_lon,
            target_latitude=task_lat,
            target_longitude=task_lon,
            speed_kmh=team.speed_kmh,
            safety_margin_minutes=request.safety_margin_minutes,
            hazard_arrival_min=_hazard_minutes(task),
            fire_arrival_grid=routing.get("fire_arrival_grid"),
            elevation_m=routing.get("elevation_m"),
            slope_deg=routing.get("slope_deg"),
            fuel=routing.get("fuel"),
            blocked_cells=routing.get("blocked_cells") or [],
            restricted_cells=routing.get("restricted_cells") or [],
        )
        result = evaluate_route_safety(route_request)
    except Exception as exc:  # noqa: BLE001 - invalid routing input fails safe
        return False, f"route_input_invalid:{type(exc).__name__}", None, None, None

    payload = result.model_dump(mode="python")
    if result.status == "SAFE":
        return True, "time_aware_route_ok", payload, result.distance_m, result.eta_minutes
    if result.status == "UNSAFE":
        return False, "route_unsafe_fire_margin", payload, result.distance_m, result.eta_minutes
    if result.status == "NO_FEASIBLE_ROUTE":
        return False, "route_no_feasible_path", payload, result.distance_m, result.eta_minutes
    if result.status == "WARNING":
        return False, "route_warning_requires_review", payload, result.distance_m, result.eta_minutes
    return False, "route_requires_verification", payload, result.distance_m, result.eta_minutes


def _task_cost(
    distance_m: float,
    task: Task,
    team: Team,
    overhead: float,
) -> float:
    slope = float((task.model_extra or {}).get("slope_deg", 0) or 0)
    slope_risk = max(0.0, slope - team.max_slope_deg)
    return distance_m / 1000.0 + overhead + slope_risk * 0.6


def _nearest_team_baseline(
    teams: list[Team],
    tasks: list[Task],
    request: OptimizationRequest,
    assigned_tasks: set[str],
    optimal_cost: float,
    optimal_coverage: int,
    feasibility: dict[tuple[int, int], tuple[bool, str]],
    raw_costs: dict[tuple[int, int], float],
) -> dict[str, Any]:
    """Compute distance-only and nearest-feasible greedy baselines."""
    team_coords = {team.id: _coordinates(team) for team in teams}
    task_coords = {task.id: _coordinates(task) for task in tasks}

    naive_rows: list[dict[str, Any]] = []
    naive_unsafe = 0
    naive_covered = 0
    for task in tasks:
        t_lat, t_lon = task_coords[task.id]
        best_team: Team | None = None
        best_distance = math.inf
        if t_lat is not None and t_lon is not None:
            for team in teams:
                lat, lon = team_coords[team.id]
                if lat is None or lon is None:
                    continue
                distance = _haversine_m(lat, lon, t_lat, t_lon)
                if distance < best_distance:
                    best_distance = distance
                    best_team = team
        if best_team is None:
            continue
        naive_covered += 1
        team_index = teams.index(best_team)
        task_index = tasks.index(task)
        _, reason = feasibility[(team_index, task_index)]
        # Determine why a naive distance-only assignment is unsafe/unverified.
        travel_min = best_distance / 1000.0 / max(1.0, best_team.speed_kmh) * 60.0
        reasons: list[str] = []
        hazard = _hazard_minutes(task)
        if task.route_status == "UNSAFE":
            reasons.append("route_classified_unsafe")
        if task.route_status == "UNKNOWN":
            reasons.append("route_safety_unknown")
        if task.route_status != "UNSAFE" and hazard is None:
            reasons.append("hazard_arrival_time_missing")
        if hazard is not None and travel_min + request.safety_margin_minutes > hazard:
            reasons.append("arrives_too_late")
        if best_team.capacity < task.required_capacity:
            reasons.append("insufficient_capacity")
        if request.routing is not None:
            t_lat2, t_lon2 = team_coords[best_team.id]
            if None not in (t_lat2, t_lon2, t_lat, t_lon):
                _, route_reason, _, _, _ = _routing_route(
                    best_team, task, t_lat2, t_lon2, t_lat, t_lon, request  # type: ignore[arg-type]
                )
                if route_reason != "time_aware_route_ok" and route_reason not in reasons:
                    reasons.append(route_reason)
        naive_unsafe += 1 if reasons else 0
        naive_rows.append(
            {
                "task_id": task.id,
                "team_id": best_team.id,
                "distance_m": round(best_distance, 1),
                "travel_minutes": round(travel_min, 2),
                "route_status": task.route_status,
                "hazard_arrival_min": hazard,
                "safety_violations": reasons,
                "naive_safe": not reasons,
                "allocator_feasibility_reason": reason,
                "allocator_raw_cost": round(raw_costs.get((team_index, task_index), 0.0), 3),
            }
        )

    # Nearest-feasible greedy baseline: tasks by priority, one task per team.
    used: set[int] = set()
    greedy_rows: list[dict[str, Any]] = []
    greedy_cost = 0.0
    for task in sorted(tasks, key=lambda item: (-item.priority, item.id)):
        task_index = tasks.index(task)
        t_lat, t_lon = task_coords[task.id]
        best: tuple[float, int] | None = None
        if t_lat is not None and t_lon is not None:
            for team_index, team in enumerate(teams):
                if team_index in used:
                    continue
                feasible, _ = feasibility[(team_index, task_index)]
                if not feasible or (team.id, task.id) in set(request.unsafe_pairs):
                    continue
                lat, lon = team_coords[team.id]
                if lat is None or lon is None:
                    continue
                distance = _haversine_m(lat, lon, t_lat, t_lon)
                if best is None or distance < best[0]:
                    best = (distance, team_index)
        if best is None:
            continue
        distance, team_index = best
        used.add(team_index)
        cost = raw_costs.get((team_index, task_index), _task_cost(distance, task, teams[team_index], (10 - task.priority) * 0.4))
        greedy_cost += cost
        greedy_rows.append(
            {
                "task_id": task.id,
                "team_id": teams[team_index].id,
                "distance_m": round(distance, 1),
                "cost": round(cost, 3),
            }
        )

    return {
        "method": "nearest_available_team_distance_only_vs_safe_greedy_vs_hungarian",
        "naive_coverage": naive_covered,
        "naive_assignments": naive_rows,
        "naive_safety_violating_assignments": naive_unsafe,
        "unsafe_assignments_avoided": naive_unsafe,
        "nearest_safe_greedy_coverage": len(greedy_rows),
        "nearest_safe_greedy_cost": round(greedy_cost, 3),
        "nearest_safe_greedy_assignments": greedy_rows,
        "optimal_coverage": optimal_coverage,
        "optimal_cost": round(optimal_cost, 3),
        "coverage_delta_vs_nearest_safe": optimal_coverage - len(greedy_rows),
        "cost_delta_vs_nearest_safe": round(optimal_cost - greedy_cost, 3),
        "notes": (
            "Naive nearest-team baseline ignores safety, capacity and route timing; "
            "any violation would be an unsafe assignment. The nearest-safe greedy baseline "
            "uses the same feasibility rules as the Hungarian optimizer and highlights the "
            "optimization benefit. Capacities are per-assignment required capacities and each "
            "team is assigned at most one task."
        ),
    }


def optimize_resources(request: OptimizationRequest) -> OptimizationResponse:
    """Assign available teams to feasible tasks at minimum weighted cost."""
    teams = [team for team in request.teams if team.available]
    tasks = list(request.tasks)
    if not tasks:
        raise ValueError("At least one task is required")
    if not teams:
        return OptimizationResponse(
            allocations=[],
            unassigned_tasks=[task.id for task in tasks],
            total_cost=0.0,
            utilization=0.0,
            coverage_summary={"requested": len(tasks), "covered": 0, "high_priority_covered": 0},
            optimization_status="NO_FEASIBLE_SOLUTION",
            verification_status="REQUIRES_VERIFICATION"
            if any(task.route_status == "UNKNOWN" for task in tasks)
            else "VERIFIED",
            verification_required_tasks=[],
            unassigned_reasons={task.id: "no_available_teams" for task in tasks},
            nearest_team_baseline={
                "method": "unavailable_no_teams",
                "naive_coverage": 0,
                "unsafe_assignments_avoided": 0,
            },
            explanation="No available teams.",
        )

    forbidden = set(request.unsafe_pairs)
    n_teams, n_tasks = len(teams), len(tasks)
    n_columns = n_tasks + n_teams
    cost = np.full((n_teams, n_columns), DUMMY_COST, dtype=float)
    feasibility: dict[tuple[int, int], tuple[bool, str]] = {}
    routes: dict[tuple[int, int], dict[str, Any]] = {}
    distances: dict[tuple[int, int], float] = {}
    travel_times: dict[tuple[int, int], float] = {}
    raw_costs: dict[tuple[int, int], float] = {}

    for team_index, team in enumerate(teams):
        team_lat, team_lon = _coordinates(team)
        for task_index, task in enumerate(tasks):
            task_lat, task_lon = _coordinates(task)
            reason = "coordinates_missing"
            feasible = False
            distance_m = math.inf
            travel_min = math.inf
            route_payload: dict[str, Any] | None = None
            if team_lat is not None and team_lon is not None and task_lat is not None and task_lon is not None:
                if request.routing is not None:
                    feasible, reason, route_payload, route_distance, route_eta = _routing_route(
                        team, task, team_lat, team_lon, task_lat, task_lon, request
                    )
                    if route_distance is not None:
                        distance_m = route_distance
                    if route_eta is not None:
                        travel_min = route_eta
                    if feasible and route_payload is not None:
                        routes[(team_index, task_index)] = route_payload
                else:
                    distance_m = _haversine_m(team_lat, team_lon, task_lat, task_lon)
                    travel_min = distance_m / 1000.0 / max(1.0, team.speed_kmh) * 60.0
                    hazard_arrival = _hazard_minutes(task)
                    feasible, reason = _route_is_safe(
                        task.route_status, hazard_arrival, request.safety_margin_minutes
                    )
                if feasible and team.capacity < task.required_capacity:
                    feasible, reason = False, "insufficient_capacity"
                if feasible and reason in ("time_aware_check_ok",) and not request.routing:
                    hazard_arrival = _hazard_minutes(task)
                    if travel_min > float(hazard_arrival) - request.safety_margin_minutes:  # type: ignore[arg-type]
                        feasible, reason = False, "arrives_too_late"
                    else:
                        reason = "time_aware_check_ok"

            feasibility[(team_index, task_index)] = (feasible, reason)
            distances[(team_index, task_index)] = distance_m
            travel_times[(team_index, task_index)] = travel_min
            if not feasible:
                cost[team_index, task_index] = FORBIDDEN_COST
                continue
            if (team.id, task.id) in forbidden:
                feasibility[(team_index, task_index)] = (False, "human_unsafe_pair")
                cost[team_index, task_index] = FORBIDDEN_COST
                continue
            raw = _task_cost(distance_m, task, team, (10.0 - task.priority) * 0.4)
            raw_costs[(team_index, task_index)] = raw
            cost[team_index, task_index] = raw

    row_indices, column_indices = linear_sum_assignment(cost)
    allocations: list[Allocation] = []
    assigned_tasks: set[str] = set()
    used_teams: set[str] = set()
    for team_index, column in zip(row_indices, column_indices):
        if column >= n_tasks:
            continue
        feasible, reason = feasibility[(team_index, column)]
        team, task = teams[team_index], tasks[column]
        if not feasible or (team.id, task.id) in forbidden:
            continue
        raw_cost = cost[team_index, column]
        if raw_cost >= FORBIDDEN_COST:
            continue
        distance_m = distances[(team_index, column)]
        travel_min = travel_times[(team_index, column)]
        route_payload = routes.get((team_index, column))
        allocation = Allocation(
            team_id=team.id,
            task_id=task.id,
            distance_m=round(distance_m, 1),
            travel_minutes=round(travel_min, 2),
            cost=round(raw_cost, 3),
            explanation=(
                f"route={task.route_status if request.routing is None else 'SAFE'}; {reason}; "
                f"distance={distance_m / 1000:.2f} km; eta={travel_min:.1f} min; "
                f"priority={task.priority}"
            ),
            route_status=task.route_status if request.routing is None else "SAFE",
            route=route_payload,
            verification_status="VERIFIED",
        )
        allocations.append(allocation)
        assigned_tasks.add(task.id)
        used_teams.add(team.id)

    # Task-level verification/unsafe reasons: explain every unassigned task.
    unassigned_reasons: dict[str, str] = {}
    verification_required: list[str] = []
    unsafe_tasks: list[str] = []
    for task_index, task in enumerate(tasks):
        if task.id in assigned_tasks:
            continue
        reasons = [feasibility[(team_index, task_index)][1] for team_index in range(n_teams)]
        if not reasons:
            unassigned_reasons[task.id] = "no_available_teams"
            continue
        # Priority for the reported reason: unsafe > verification > capacity > other.
        if any(item in UNSAFE_REASONS for item in reasons):
            primary = next(item for item in reasons if item in UNSAFE_REASONS)
            unsafe_tasks.append(task.id)
        elif all(item in VERIFICATION_REASONS for item in reasons):
            primary = next(item for item in reasons if item in VERIFICATION_REASONS)
            verification_required.append(task.id)
        else:
            primary = reasons[0]
            if primary in VERIFICATION_REASONS:
                verification_required.append(task.id)
        unassigned_reasons[task.id] = primary

    verification_status = "REQUIRES_VERIFICATION" if verification_required else "VERIFIED"
    unassigned = [task.id for task in tasks if task.id not in assigned_tasks]
    high_priority_total = sum(1 for task in tasks if task.priority >= 7)
    high_priority_covered = sum(
        1 for task in tasks if task.priority >= 7 and task.id in assigned_tasks
    )
    utilization = len(used_teams) / len(teams)
    total_cost = round(sum(item.cost for item in allocations), 3)

    if not allocations:
        status = "NO_FEASIBLE_SOLUTION"
        explanation = (
            "No safe, capacity-feasible assignments exist under current constraints."
        )
        if verification_required:
            explanation += (
                " Tasks requiring human verification (missing/unknown route safety or "
                f"fire-arrival timing): {', '.join(verification_required)}."
            )
        if unsafe_tasks:
            explanation += f" Unsafe tasks excluded: {', '.join(unsafe_tasks)}."
    elif unassigned:
        status = "FEASIBLE_WITH_UNASSIGNED"
        explanation = (
            "Some tasks were excluded because routes were unsafe/unknown, unverified or "
            "resources were insufficient."
        )
        if verification_required:
            explanation += f" REQUIRES_VERIFICATION: {', '.join(verification_required)}."
    else:
        status = "OPTIMAL"
        explanation = "All tasks were assigned under the deterministic minimum-cost policy."

    baseline = _nearest_team_baseline(
        teams,
        tasks,
        request,
        assigned_tasks,
        total_cost,
        len(assigned_tasks),
        feasibility,
        raw_costs,
    )

    return OptimizationResponse(
        allocations=allocations,
        unassigned_tasks=unassigned,
        total_cost=total_cost,
        utilization=round(utilization, 3),
        coverage_summary={
            "requested": float(len(tasks)),
            "covered": float(len(assigned_tasks)),
            "high_priority_total": float(high_priority_total),
            "high_priority_covered": float(high_priority_covered),
        },
        optimization_status=status,  # type: ignore[arg-type]
        verification_status=verification_status,  # type: ignore[arg-type]
        verification_required_tasks=verification_required,
        unassigned_reasons=unassigned_reasons,
        nearest_team_baseline=baseline,
        explanation=explanation,
    )
