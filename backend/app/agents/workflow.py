"""Structured three-agent workflow with persistence, traceability and human gates.

State machine (enforced server-side):

    PENDING -> APPROVED / REJECTED / MODIFIED
    MODIFIED -> APPROVED / REJECTED / MODIFIED
    APPROVED -> EXECUTION_REPORTED (requires human execution report)
    EXECUTION_REPORTED -> CLOSED
    REJECTED -> CLOSED

LLM use is optional and not required here; the agents are deterministic and the
system only *records* execution reports — it never auto-dispatches resources.
"""

from __future__ import annotations

import json
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from ..config import settings
from ..logging_config import logger
from ..schemas.decision import (
    ActionRecommendation,
    AgentTrace,
    ApprovalEvent,
    ApprovalRequest,
    CloseRequest,
    DecisionRequest,
    DecisionResponse,
    ExecutionReport,
    ExecutionReportRequest,
    ModificationRecord,
    ModifyRequest,
)
from .recommendation_agent import recommend_actions
from .resource_agent import allocate_resources
from .risk_agent import assess_risk

_store_lock = threading.Lock()


def _store_path() -> Path:
    return settings.decision_store


def _read_store() -> dict[str, dict[str, Any]]:
    path = _store_path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception as exc:  # pragma: no cover - corrupt persistence guard
        logger.warning("Decision store unreadable (%s); starting empty", exc)
        return {}


def _write_store(store: dict[str, dict[str, Any]]) -> None:
    path = _store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(store, indent=2, default=str), encoding="utf-8")
    tmp.replace(path)


def _persist(decision: DecisionResponse) -> None:
    with _store_lock:
        store = _read_store()
        store[decision.decision_id] = decision.model_dump(mode="json")
        _write_store(store)


def _load(decision_id: str) -> DecisionResponse | None:
    with _store_lock:
        payload = _read_store().get(decision_id)
    if not payload:
        return None
    try:
        return DecisionResponse.model_validate(payload)
    except Exception as exc:  # pragma: no cover - corrupt record guard
        logger.warning("Decision %s could not be parsed: %s", decision_id, exc)
        return None


def _record_event(
    decision: DecisionResponse,
    *,
    from_status: str,
    to_status: str,
    reviewer: str,
    note: str | None,
    details: dict[str, Any] | None = None,
) -> None:
    decision.approval_history.append(
        ApprovalEvent(
            from_status=from_status,
            to_status=to_status,  # type: ignore[arg-type]
            reviewer=reviewer,
            note=note,
            timestamp=datetime.now(timezone.utc),
            details=details,
        )
    )
    decision.approval_status = to_status  # type: ignore[assignment]
    for recommendation in decision.recommendations:
        recommendation.approval_status = to_status  # type: ignore[assignment]


def analyze(request: DecisionRequest) -> DecisionResponse:
    """Run risk → resource → recommendation with deterministic state passing."""
    payload = request.model_dump(mode="python")
    payload["unsafe_pairs"] = [tuple(pair) for pair in payload.get("unsafe_pairs", [])]

    risk, risk_context = assess_risk(payload)
    risk_trace = AgentTrace(
        agent="risk_assessment",
        status="OK" if not risk_context["warnings"] else "DEGRADED",
        inputs=[
            "occurrence_predictions",
            "incidents",
            "simulation",
            "weather",
            "terrain",
            "rangers",
        ],
        outputs=["risk_score", "risk_class", "priority", "high_risk_zones"],
        evidence=risk.evidence,
        explanation=(
            f"Weighted evidence score {risk.risk_score} classified {risk.risk_class}. "
            "Simulated values are labelled and not treated as observations."
        ),
        warnings=risk_context["warnings"],
    )

    plan, resource_context = allocate_resources(risk, payload)
    resource_warnings = list(resource_context.get("warnings") or [])
    if plan.verification_status == "REQUIRES_VERIFICATION":
        resource_warnings.append(
            "REQUIRES_VERIFICATION: route safety or fire-arrival timing missing for tasks: "
            + ", ".join(plan.verification_required_tasks)
        )
    if plan.nearest_team_baseline.get("unsafe_assignments_avoided"):
        resource_warnings.append(
            "Naive nearest-team baseline would have made "
            f"{plan.nearest_team_baseline['unsafe_assignments_avoided']} unsafe/unverified "
            "assignment(s); safety policy excluded them."
        )
    resource_trace = AgentTrace(
        agent="resource_management",
        status=(
            "OK"
            if resource_context["optimization_status"] == "OPTIMAL"
            and plan.verification_status == "VERIFIED"
            else "DEGRADED"
        ),
        inputs=["risk_assessment", "teams", "incidents", "safety_constraints", "routing"],
        outputs=[
            "assignments",
            "unassigned_tasks",
            "utilization",
            "verification_status",
            "nearest_team_baseline",
        ],
        evidence=[
            f"optimization_status={resource_context['optimization_status']}",
            f"verification_status={plan.verification_status}",
            plan.explanation,
        ],
        explanation=plan.explanation,
        warnings=resource_warnings,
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
        + resource_warnings
        + recommendation_context["warnings"]
    )
    evidence_provenance = {
        "occurrence_predictions": (
            "MODEL_PREDICTION" if payload.get("occurrence_predictions") else "UNKNOWN"
        ),
        "incidents": "OBSERVED" if payload.get("incidents") else "UNKNOWN",
        "simulation": "SIMULATION" if payload.get("simulation") else "UNKNOWN",
        "weather": "OPERATOR_INPUT" if payload.get("weather") else "UNKNOWN",
        "terrain": "OPERATOR_INPUT" if payload.get("terrain") else "UNKNOWN",
        "teams": "OPERATOR_INPUT" if payload.get("teams") else "UNKNOWN",
        "routing": "SIMULATION" if payload.get("routing") else "UNKNOWN",
    }
    generated_at = datetime.now(timezone.utc)
    response = DecisionResponse(
        decision_id=str(uuid4()),
        generated_at=generated_at,
        risk_assessment=risk,
        resource_plan=plan,
        recommendations=recommendations,
        trace=[risk_trace, resource_trace, recommendation_trace],
        approval_status="PENDING",
        approval_history=[
            ApprovalEvent(
                from_status=None,
                to_status="PENDING",
                reviewer="system:workflow",
                note="Decision generated; human approval required before any action.",
                timestamp=generated_at,
                details={"workflow_version": "three-agent-deterministic-v2"},
            )
        ],
        evidence_provenance=evidence_provenance,
        warnings=warnings,
    )
    _persist(response)
    logger.info(
        "Decision %s generated with action %s (approval=PENDING)",
        response.decision_id,
        recommendations[0].action,
    )
    return response


def approve(request: ApprovalRequest) -> DecisionResponse | None:
    """Record human approval/rejection; never auto-executes an action."""
    decision = _load(request.decision_id)
    if not decision:
        return None
    if decision.approval_status not in ("PENDING", "MODIFIED"):
        raise ValueError(
            f"Decision is {decision.approval_status}; approval only allowed from "
            "PENDING or MODIFIED"
        )
    new_status = "APPROVED" if request.approved else "REJECTED"
    _record_event(
        decision,
        from_status=decision.approval_status,
        to_status=new_status,
        reviewer=request.reviewer,
        note=request.note,
        details={"approved": request.approved},
    )
    _persist(decision)
    logger.info(
        "Decision %s %s by %s", decision.decision_id, decision.approval_status, request.reviewer
    )
    return decision


def modify(request: ModifyRequest) -> DecisionResponse | None:
    """Human modification of a pending/approved decision; requires re-approval."""
    decision = _load(request.decision_id)
    if not decision:
        return None
    if decision.approval_status not in ("PENDING", "MODIFIED", "APPROVED", "REJECTED"):
        raise ValueError(
            f"Decision is {decision.approval_status}; cannot modify after execution/closure"
        )
    changes: dict[str, Any] = {}
    if decision.recommendations:
        recommendation = decision.recommendations[0]
        before = {
            "action": recommendation.action,
            "target": dict(recommendation.target),
            "assigned_resources": list(recommendation.assigned_resources),
        }
        if request.action_override is not None:
            recommendation.action = request.action_override
        if request.target_override is not None:
            recommendation.target = dict(request.target_override)
        if request.assigned_resources_override is not None:
            recommendation.assigned_resources = list(request.assigned_resources_override)
        changes = {
            "before": before,
            "after": {
                "action": recommendation.action,
                "target": dict(recommendation.target),
                "assigned_resources": list(recommendation.assigned_resources),
            },
        }
    now = datetime.now(timezone.utc)
    decision.modifications.append(
        ModificationRecord(
            reviewer=request.reviewer,
            note=request.note,
            timestamp=now,
            changes=changes,
        )
    )
    _record_event(
        decision,
        from_status=decision.approval_status,
        to_status="MODIFIED",
        reviewer=request.reviewer,
        note=request.note,
        details=changes,
    )
    _persist(decision)
    logger.info("Decision %s modified by %s", decision.decision_id, request.reviewer)
    return decision


def report_execution(request: ExecutionReportRequest) -> DecisionResponse | None:
    """Record a human execution report. Requires prior APPROVED status."""
    decision = _load(request.decision_id)
    if not decision:
        return None
    if decision.approval_status != "APPROVED":
        raise ValueError(
            "Execution can only be reported for human-APPROVED decisions "
            f"(current status: {decision.approval_status})"
        )
    now = datetime.now(timezone.utc)
    decision.execution_report = ExecutionReport(
        reviewer=request.reviewer,
        note=request.note,
        reported_at=now,
        executed_actions=list(request.executed_actions),
        outcome=request.outcome,
    )
    _record_event(
        decision,
        from_status=decision.approval_status,
        to_status="EXECUTION_REPORTED",
        reviewer=request.reviewer,
        note=request.note,
        details={"outcome": request.outcome, "actions": len(request.executed_actions)},
    )
    _persist(decision)
    logger.info(
        "Decision %s execution reported by %s (outcome=%s)",
        decision.decision_id,
        request.reviewer,
        request.outcome,
    )
    return decision


def close_decision(request: CloseRequest) -> DecisionResponse | None:
    """Close a rejected or execution-reported decision with an audit note."""
    decision = _load(request.decision_id)
    if not decision:
        return None
    if decision.approval_status not in ("EXECUTION_REPORTED", "REJECTED"):
        raise ValueError(
            "Decision can only be closed after EXECUTION_REPORTED or REJECTED "
            f"(current status: {decision.approval_status})"
        )
    now = datetime.now(timezone.utc)
    decision.closed_at = now
    _record_event(
        decision,
        from_status=decision.approval_status,
        to_status="CLOSED",
        reviewer=request.reviewer,
        note=request.note,
    )
    _persist(decision)
    logger.info("Decision %s closed by %s", decision.decision_id, request.reviewer)
    return decision


def get_decision(decision_id: str) -> DecisionResponse | None:
    return _load(decision_id)


def list_decisions(limit: int = 50) -> list[DecisionResponse]:
    with _store_lock:
        payloads = list(_read_store().values())
    decisions: list[DecisionResponse] = []
    for payload in payloads:
        try:
            decisions.append(DecisionResponse.model_validate(payload))
        except Exception:  # pragma: no cover - skip corrupt entries
            continue
    decisions.sort(key=lambda item: item.generated_at, reverse=True)
    return decisions[: max(1, limit)]
