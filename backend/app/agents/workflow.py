"""Structured three-agent workflow with traceability and human approval gate."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from ..logging_config import logger
from ..schemas.decision import (
    AgentTrace,
    ApprovalRequest,
    DecisionRequest,
    DecisionResponse,
)
from .recommendation_agent import recommend_actions
from .resource_agent import allocate_resources
from .risk_agent import assess_risk

_decision_store: dict[str, DecisionResponse] = {}


def analyze(request: DecisionRequest) -> DecisionResponse:
    """Run risk → resource → recommendation with deterministic state passing."""
    payload = request.model_dump(mode="python")
    payload["unsafe_pairs"] = [tuple(pair) for pair in payload.get("unsafe_pairs", [])]

    risk, risk_context = assess_risk(payload)
    risk_trace = AgentTrace(
        agent="risk_assessment",
        status="OK" if not risk_context["warnings"] else "DEGRADED",
        inputs=["occurrence_predictions", "incidents", "simulation", "weather", "terrain", "rangers"],
        outputs=["risk_score", "risk_class", "priority", "high_risk_zones"],
        evidence=risk.evidence,
        explanation=(
            f"Weighted evidence score {risk.risk_score} classified {risk.risk_class}. "
            "Simulated values are labelled and not treated as observations."
        ),
        warnings=risk_context["warnings"],
    )

    plan, resource_context = allocate_resources(risk, payload)
    resource_trace = AgentTrace(
        agent="resource_management",
        status="OK" if resource_context["optimization_status"] == "OPTIMAL" else "DEGRADED",
        inputs=["risk_assessment", "teams", "incidents", "safety_constraints"],
        outputs=["assignments", "unassigned_tasks", "utilization"],
        evidence=[f"optimization_status={resource_context['optimization_status']}", plan.explanation],
        explanation=plan.explanation,
        warnings=resource_context["warnings"],
    )

    recommendations, recommendation_context = recommend_actions(risk, plan, payload)
    recommendation_trace = AgentTrace(
        agent="action_recommendation",
        status="OK",
        inputs=["risk_assessment", "resource_plan", "simulation", "incidents"],
        outputs=["action", "target", "assigned_resources", "approval_status"],
        evidence=recommendations[0].evidence,
        explanation=recommendations[0].expected_benefit,
        warnings=recommendation_context["warnings"],
    )

    warnings = (
        risk_context["warnings"]
        + resource_context["warnings"]
        + recommendation_context["warnings"]
    )
    response = DecisionResponse(
        decision_id=str(uuid4()),
        generated_at=datetime.now(timezone.utc),
        risk_assessment=risk,
        resource_plan=plan,
        recommendations=recommendations,
        trace=[risk_trace, resource_trace, recommendation_trace],
        approval_status="PENDING",
        warnings=warnings,
    )
    _decision_store[response.decision_id] = response
    logger.info("Decision %s generated with action %s", response.decision_id, recommendations[0].action)
    return response


def approve(request: ApprovalRequest) -> DecisionResponse | None:
    """Record human approval/rejection; never auto-executes an action."""
    decision = _decision_store.get(request.decision_id)
    if not decision:
        return None
    decision.approval_status = "APPROVED" if request.approved else "REJECTED"
    for recommendation in decision.recommendations:
        recommendation.approval_status = decision.approval_status
    logger.info(
        "Decision %s %s by %s", decision.decision_id, decision.approval_status, request.reviewer
    )
    return decision


def get_decision(decision_id: str) -> DecisionResponse | None:
    return _decision_store.get(decision_id)
