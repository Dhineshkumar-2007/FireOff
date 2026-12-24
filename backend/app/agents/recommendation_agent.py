"""Agent 3: action recommendation with human approval gate."""

from __future__ import annotations

from typing import Any

from ..schemas.decision import ActionRecommendation, ResourcePlan, RiskAssessment


def recommend_actions(
    risk: RiskAssessment,
    plan: ResourcePlan,
    payload: dict[str, Any],
) -> tuple[list[ActionRecommendation], dict[str, Any]]:
    """Translate structured risk/allocation evidence into proposed actions."""
    evidence = list(risk.evidence)
    evidence.append(f"risk_class={risk.risk_class}")
    evidence.append(f"assignments={len(plan.assignments)}")
    warnings: list[str] = []

    incidents = [item for item in payload.get("incidents", []) if isinstance(item, dict)]
    unsafe_incidents = [item for item in incidents if item.get("route_status") == "UNSAFE"]
    simulation = payload.get("simulation") or {}
    trap_total = 0
    for scenario in simulation.get("scenarios", []) if isinstance(simulation, dict) else []:
        trap_total += int((scenario.get("summary") or {}).get("trap_cells") or 0)

    if unsafe_incidents and not plan.assignments:
        action = "NO_SAFE_ROUTE"
        target = {"incident_id": unsafe_incidents[0].get("incident_id")}
        benefit = "Prevents assigning crews to an unsafe route; requests human reassessment."
    elif trap_total > 4 and risk.risk_score >= 0.7:
        action = "EVACUATE_AREA"
        target = {
            "reason": "simulated_canyon_entrapment",
            "cells": trap_total,
        }
        benefit = "Moves crews away from projected entrapment terrain before access is lost."
    elif plan.assignments and risk.risk_score >= 0.45:
        action = "DEPLOY_TEAM"
        assignment = plan.assignments[0]
        target = {
            "task_id": assignment.get("task_id"),
            "team_id": assignment.get("team_id"),
        }
        benefit = f"Covers highest-priority feasible task at cost {assignment.get('cost')}."
    elif incidents:
        action = "VERIFY_INCIDENT"
        target = {"incident_id": incidents[0].get("incident_id")}
        benefit = "Confirms an observed detection before committing crews."
    else:
        action = "MONITOR_ONLY"
        target = {}
        benefit = "No threshold-crossing evidence supplied; maintain observation."

    if not payload.get("occurrence_predictions"):
        warnings.append("Action recommendation has no occurrence prediction evidence")
    if not incidents:
        warnings.append("Action recommendation has no observed incident evidence")

    uncertainty = 0.0
    uncertainty += 0.25 if not payload.get("occurrence_predictions") else 0.0
    uncertainty += 0.25 if not incidents else 0.0
    uncertainty += 0.2 if not simulation else 0.0
    uncertainty += 0.1 if plan.unassigned_tasks else 0.0
    uncertainty = min(1.0, uncertainty)

    recommendation = ActionRecommendation(
        action=action,  # type: ignore[arg-type]
        target=target,
        assigned_resources=[
            str(item.get("team_id")) for item in plan.assignments if item.get("team_id")
        ],
        priority=risk.priority,
        evidence=evidence[:10],
        expected_benefit=benefit,
        uncertainty=round(uncertainty, 3),
        approval_status="PENDING",
    )
    return [recommendation], {"warnings": warnings, "uncertainty": uncertainty}
