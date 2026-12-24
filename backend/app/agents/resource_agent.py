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
        # A route is SAFE only when an external evaluator supplies both the
        # route classification and fire-arrival timing. This agent never
        # derives SAFE from team proximity alone.
        hazard_arrival = zone.get("hazard_arrival_min")
        supplied_status = zone.get("route_status")
        if (
            supplied_status in {"SAFE", "WARNING", "UNSAFE", "UNKNOWN"}
            and hazard_arrival is not None
        ):
            route_status = supplied_status
        elif lat is not None and lon is not None:
            route_status = "WARNING"
        else:
            route_status = "UNKNOWN"
        task_payload = {
            "id": f"zone-{index + 1}",
            "latitude": lat,
            "longitude": lon,
            "priority": max(1, min(10, int(zone.get("probability", 0.5) * 10))),
            "required_capacity": 2 if zone.get("probability", 0) >= 0.75 else 1,
            "route_status": route_status,
            "hazard_arrival_min": hazard_arrival,
            "slope_deg": zone.get("slope_deg"),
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
                latitude=11.6114,
                longitude=76.4752,
                priority=1,
                required_capacity=1,
                route_status="UNKNOWN",
            )
        )
        warnings.append("No actionable zones or incidents; created monitor-only task")

    request = OptimizationRequest(
        teams=teams,
        tasks=tasks,
        unsafe_pairs=[tuple(pair) for pair in payload.get("unsafe_pairs", [])],
        safety_margin_minutes=float(payload.get("safety_margin_minutes", 10)),
        routing=payload.get("routing"),
    )
    result = optimize_resources(request)

    assignments = [item.model_dump(mode="python") for item in result.allocations]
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
        optimization_status=result.optimization_status,
        verification_status=result.verification_status,
        verification_required_tasks=result.verification_required_tasks,
        unassigned_reasons=result.unassigned_reasons,
        nearest_team_baseline=result.nearest_team_baseline,
    )
    context = {
        "warnings": warnings,
        "optimization_status": result.optimization_status,
        "verification_status": result.verification_status,
        "total_cost": result.total_cost,
    }
    return plan, context
