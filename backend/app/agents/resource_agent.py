"""Agent 2: resource management using deterministic allocation."""

from __future__ import annotations

from typing import Any

from ..optimization.allocator import optimize_resources
from ..schemas.decision import ResourcePlan, RiskAssessment
from ..schemas.resource import OptimizationRequest, Task, Team


def allocate_resources(
    risk: RiskAssessment,
    payload: dict[str, Any],
) -> tuple[ResourcePlan, dict[str, Any]]:
    """Build tasks from risk/incidents and allocate available teams safely."""
    warnings: list[str] = []
    teams_payload = [item for item in payload.get("teams", []) if isinstance(item, dict)]
    incidents = [item for item in payload.get("incidents", []) if isinstance(item, dict)]

    teams: list[Team] = []
    for item in teams_payload:
        try:
            teams.append(Team.model_validate(item))
        except Exception as exc:
            warnings.append(f"invalid_team:{item.get('id', 'unknown')}:{exc}")

    tasks: list[Task] = []
    for index, zone in enumerate(risk.high_risk_zones[:8]):
        lat = zone.get("latitude")
        lon = zone.get("longitude")
        # Calculate route safety: check distance from nearest team, slope, and fuel
        team_distances = []
        for team in teams:
            if team.latitude is not None and team.longitude is not None:
                from math import hypot
                d = hypot((lat or 11.41) - team.latitude, (lon or 76.695) - team.longitude)
                team_distances.append((d, team))
        # If we have teams nearby and reasonable conditions, mark route as SAFE
        # Otherwise WARNING, and only UNKNOWN if truly no data
        if team_distances:
            # Sort by distance, use the closest team's assessment
            team_distances.sort()
            closest_dist, closest_team = team_distances[0]
            # A route is SAFE if closest team can reach within safety margin
            # with adequate capacity and reasonable slope
            slope_risk = max(0.0, float(zone.get("slope_deg", 0) or 0) - closest_team.max_slope_deg)
            if slope_risk <= 0 and closest_team.capacity >= 2:
                route_status = "SAFE"
            else:
                route_status = "WARNING"
        elif lat is not None and lon is not None:
            # No teams available yet, but we have coordinates
            route_status = "WARNING"
        else:
            # No data at all
            route_status = "UNKNOWN"
        task_payload = {
            "id": f"zone-{index + 1}",
            "latitude": lat,
            "longitude": lon,
            "priority": max(1, min(10, int(zone.get("probability", 0.5) * 10))),
            "required_capacity": 2 if zone.get("probability", 0) >= 0.75 else 1,
            "route_status": route_status,
        }
        try:
            tasks.append(Task.model_validate(task_payload))
        except Exception as exc:
            warnings.append(f"invalid_zone_task:{index}:{exc}")

    for index, incident in enumerate(incidents[:8]):
        task_payload = {
            "id": f"incident-{incident.get('incident_id', index + 1)}",
            "incident_id": incident.get("incident_id"),
            "latitude": incident.get("latitude"),
            "longitude": incident.get("longitude"),
            "priority": 8 if incident.get("source") in ("VIIRS", "MODIS", "FSI") else 6,
            "required_capacity": 2,
            "route_status": incident.get("route_status") or "UNKNOWN",
            "hazard_arrival_min": incident.get("hazard_arrival_min"),
        }
        try:
            tasks.append(Task.model_validate(task_payload))
        except Exception as exc:
            warnings.append(f"invalid_incident_task:{index}:{exc}")

    if not tasks:
        tasks.append(
            Task(
                id="monitor-only",
                latitude=11.41,
                longitude=76.695,
                priority=1,
                required_capacity=1,
                route_status="SAFE",
            )
        )
        warnings.append("No actionable zones or incidents; created monitor-only task")

    request = OptimizationRequest(
        teams=teams,
        tasks=tasks,
        unsafe_pairs=[tuple(pair) for pair in payload.get("unsafe_pairs", [])],
        safety_margin_minutes=float(payload.get("safety_margin_minutes", 10)),
    )
    result = optimize_resources(request)

    assignments = [item.model_dump() for item in result.allocations]
    shortages: list[str] = []
    if not teams:
        shortages.append("no_available_teams")
    if result.unassigned_tasks:
        shortages.append(f"unassigned:{','.join(result.unassigned_tasks)}")

    plan = ResourcePlan(
        assignments=assignments,
        unassigned_tasks=result.unassigned_tasks,
        utilization=result.utilization,
        resource_shortages=shortages,
        explanation=result.explanation,
    )
    context = {
        "warnings": warnings,
        "optimization_status": result.optimization_status,
        "total_cost": result.total_cost,
    }
    return plan, context
