"""Deterministic ranger/task allocation with safety constraints.

Numerical optimization uses SciPy's Hungarian algorithm. No LLM is used.
Unsafe or unknown routes are never allocated.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from scipy.optimize import linear_sum_assignment

from ..schemas.resource import Allocation, OptimizationRequest, OptimizationResponse

FORBIDDEN_COST = 1_000_000.0
DUMMY_COST = 10_000.0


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


def _route_is_safe(task_route: str, hazard_arrival_min: float | None, margin: float) -> tuple[bool, str]:
    if task_route == "UNSAFE":
        return False, "route_classified_unsafe"
    if task_route == "UNKNOWN":
        return False, "route_safety_unknown"
    if hazard_arrival_min is None:
        # Without fire-arrival timing even a SAFE-labelled route is unverified.
        return False, "hazard_arrival_time_missing"
    if hazard_arrival_min - margin <= 0:
        return False, "insufficient_safety_margin"
    return True, "time_aware_check_ok"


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
            explanation="No available teams.",
        )

    forbidden = set(request.unsafe_pairs)
    n_teams, n_tasks = len(teams), len(tasks)
    n_columns = n_tasks + n_teams
    cost = np.full((n_teams, n_columns), DUMMY_COST, dtype=float)
    feasibility: dict[tuple[int, int], tuple[bool, str]] = {}

    for team_index, team in enumerate(teams):
        team_lat, team_lon = _coordinates(team)
        for task_index, task in enumerate(tasks):
            task_lat, task_lon = _coordinates(task)
            reason = "coordinates_missing"
            feasible = False
            distance_m = math.inf
            if team_lat is not None and team_lon is not None and task_lat is not None and task_lon is not None:
                distance_m = _haversine_m(team_lat, team_lon, task_lat, task_lon)
                travel_min = distance_m / 1000.0 / max(1.0, team.speed_kmh) * 60.0
                hazard_arrival = None
                raw_hazard = (task.model_extra or {}).get("hazard_arrival_min")
                if raw_hazard is not None:
                    try:
                        hazard_arrival = float(raw_hazard)
                    except (TypeError, ValueError):
                        hazard_arrival = None
                feasible, reason = _route_is_safe(
                    task.route_status, hazard_arrival, request.safety_margin_minutes
                )
                if feasible and team.capacity < task.required_capacity:
                    feasible, reason = False, "insufficient_capacity"
                if feasible and reason == "time_aware_check_ok":
                    if travel_min > hazard_arrival - request.safety_margin_minutes:
                        feasible, reason = False, "arrives_too_late"

            feasibility[(team_index, task_index)] = (feasible, reason)
            if not feasible:
                cost[team_index, task_index] = FORBIDDEN_COST
                continue
            if (team.id, task.id) in forbidden:
                cost[team_index, task_index] = FORBIDDEN_COST
                continue
            slope_risk = max(0.0, float((task.model_extra or {}).get("slope_deg", 0) or 0) - team.max_slope_deg)
            cost[team_index, task_index] = (
                distance_m / 1000.0
                + (10.0 - task.priority) * 0.4
                + slope_risk * 0.6
            )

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
        team_lat, team_lon = _coordinates(team)
        task_lat, task_lon = _coordinates(task)
        distance_m = (
            _haversine_m(team_lat, team_lon, task_lat, task_lon)
            if None not in (team_lat, team_lon, task_lat, task_lon)
            else 0.0
        )
        travel_min = distance_m / 1000.0 / max(1.0, team.speed_kmh) * 60.0
        allocations.append(
            Allocation(
                team_id=team.id,
                task_id=task.id,
                distance_m=round(distance_m, 1),
                travel_minutes=round(travel_min, 2),
                cost=round(raw_cost, 3),
                explanation=(
                    f"route={task.route_status}; {reason}; distance={distance_m / 1000:.2f} km; "
                    f"priority={task.priority}"
                ),
                route_status=task.route_status,
            )
        )
        assigned_tasks.add(task.id)
        used_teams.add(team.id)

    unassigned = [task.id for task in tasks if task.id not in assigned_tasks]
    high_priority_total = sum(1 for task in tasks if task.priority >= 7)
    high_priority_covered = sum(
        1
        for task in tasks
        if task.priority >= 7 and task.id in assigned_tasks
    )
    utilization = len(used_teams) / len(teams)
    if not allocations:
        status = "NO_FEASIBLE_SOLUTION"
        explanation = "No safe, capacity-feasible assignments exist under current constraints."
    elif unassigned:
        status = "FEASIBLE_WITH_UNASSIGNED"
        explanation = "Some tasks were excluded because routes were unsafe/unknown or resources were insufficient."
    else:
        status = "OPTIMAL"
        explanation = "All tasks were assigned under the deterministic minimum-cost policy."

    return OptimizationResponse(
        allocations=allocations,
        unassigned_tasks=unassigned,
        total_cost=round(sum(item.cost for item in allocations), 3),
        utilization=round(utilization, 3),
        coverage_summary={
            "requested": float(len(tasks)),
            "covered": float(len(assigned_tasks)),
            "high_priority_total": float(high_priority_total),
            "high_priority_covered": float(high_priority_covered),
        },
        optimization_status=status,  # type: ignore[arg-type]
        explanation=explanation,
    )
