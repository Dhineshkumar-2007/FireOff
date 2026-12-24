from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from backend.app.agents.workflow import (
    analyze,
    approve,
    close_decision,
    get_decision,
    list_decisions,
    modify,
    report_execution,
)
from backend.app.config import settings
from backend.app.main import app
from backend.app.schemas.decision import (
    ApprovalRequest,
    CloseRequest,
    DecisionRequest,
    ExecutionReportRequest,
    ModifyRequest,
)

client = TestClient(app)


def _decision_request() -> DecisionRequest:
    return DecisionRequest(
        occurrence_predictions=[
            {
                "cell_id": "a",
                "latitude": 11.6114,
                "longitude": 76.4752,
                "probability": 0.88,
                "risk_category": "CRITICAL",
            }
        ],
        incidents=[
            {
                "incident_id": "VIIRS-1",
                "latitude": 11.6115,
                "longitude": 76.4753,
                "source": "VIIRS",
                "route_status": "SAFE",
                "hazard_arrival_min": 60,
            }
        ],
        teams=[
            {
                "id": "alpha",
                "latitude": 11.6100,
                "longitude": 76.4740,
                "capacity": 4,
                "speed_kmh": 15,
                "available": True,
            }
        ],
        weather={"relative_humidity": 25, "consecutive_dry_days": 18},
        terrain={"slope_deg": 17, "fuel_load_factor": 0.9},
    )


def test_decision_is_persisted_and_full_lifecycle_is_audited():
    response = analyze(_decision_request())
    assert response.approval_status == "PENDING"
    assert response.requires_human_approval is True
    assert settings.decision_store.exists()
    stored = json.loads(settings.decision_store.read_text(encoding="utf-8"))
    assert response.decision_id in stored
    assert response.approval_history[0].to_status == "PENDING"
    assert response.evidence_provenance["occurrence_predictions"] == "MODEL_PREDICTION"
    assert response.evidence_provenance["incidents"] == "OBSERVED"

    modified = modify(
        ModifyRequest(
            decision_id=response.decision_id,
            reviewer="range-officer",
            note="Restrict to verified team",
            assigned_resources_override=["alpha"],
            target_override={"task_id": "manual-check", "team_id": "alpha"},
        )
    )
    assert modified is not None
    assert modified.approval_status == "MODIFIED"
    assert modified.modifications[0].reviewer == "range-officer"
    assert modified.recommendations[0].approval_status == "MODIFIED"
    assert modified.recommendations[0].target["task_id"] == "manual-check"

    approved = approve(
        ApprovalRequest(
            decision_id=response.decision_id,
            approved=True,
            reviewer="senior-officer",
            note="approved after modification",
        )
    )
    assert approved is not None
    assert approved.approval_status == "APPROVED"
    assert approved.approval_history[-1].from_status == "MODIFIED"
    assert approved.approval_history[-1].to_status == "APPROVED"

    reported = report_execution(
        ExecutionReportRequest(
            decision_id=response.decision_id,
            reviewer="field-lead",
            note="team deployed",
            executed_actions=[{"action": "DEPLOY_TEAM", "team_id": "alpha"}],
            outcome="DEPLOYED",
        )
    )
    assert reported is not None
    assert reported.approval_status == "EXECUTION_REPORTED"
    assert reported.execution_report is not None
    assert reported.execution_report.dispatched_by_system is False
    assert reported.execution_report.outcome == "DEPLOYED"

    closed = close_decision(
        CloseRequest(
            decision_id=response.decision_id,
            reviewer="senior-officer",
            note="incident contained",
        )
    )
    assert closed is not None
    assert closed.approval_status == "CLOSED"
    assert closed.closed_at is not None
    assert len(closed.approval_history) == 5
    assert get_decision(response.decision_id).approval_status == "CLOSED"
    assert list_decisions()[0].decision_id == response.decision_id

    with pytest.raises(ValueError):
        approve(
            ApprovalRequest(
                decision_id=response.decision_id,
                approved=True,
                reviewer="late",
            )
        )


def test_execution_requires_human_approval_and_rejection_can_close():
    response = analyze(DecisionRequest())
    with pytest.raises(ValueError):
        report_execution(
            ExecutionReportRequest(
                decision_id=response.decision_id,
                reviewer="field-lead",
            )
        )
    rejected = approve(
        ApprovalRequest(
            decision_id=response.decision_id,
            approved=False,
            reviewer="officer",
            note="no verified evidence",
        )
    )
    assert rejected is not None and rejected.approval_status == "REJECTED"
    closed = close_decision(
        CloseRequest(decision_id=response.decision_id, reviewer="officer", note="archived")
    )
    assert closed is not None and closed.approval_status == "CLOSED"


def test_decision_api_lifecycle_and_conflict_codes():
    analyzed = client.post(
        "/api/decisions/analyze",
        json={
            "teams": [
                {
                    "id": "alpha",
                    "latitude": 11.61,
                    "longitude": 76.474,
                    "capacity": 4,
                }
            ]
        },
    )
    assert analyzed.status_code == 200
    body = analyzed.json()
    assert body["approval_status"] == "PENDING"
    decision_id = body["decision_id"]

    history = client.get(f"/api/decisions/{decision_id}/history")
    assert history.status_code == 200
    assert history.json()["approval_history"]

    too_early = client.post(
        "/api/decisions/report-execution",
        json={"decision_id": decision_id, "reviewer": "lead"},
    )
    assert too_early.status_code == 409

    approved = client.post(
        "/api/decisions/approve",
        json={"decision_id": decision_id, "approved": True, "reviewer": "officer"},
    )
    assert approved.status_code == 200
    assert approved.json()["approval_status"] == "APPROVED"

    reported = client.post(
        "/api/decisions/report-execution",
        json={
            "decision_id": decision_id,
            "reviewer": "lead",
            "executed_actions": [{"action": "MONITOR_ONLY"}],
            "outcome": "REPORTED",
        },
    )
    assert reported.status_code == 200
    assert reported.json()["approval_status"] == "EXECUTION_REPORTED"

    closed = client.post(
        "/api/decisions/close",
        json={"decision_id": decision_id, "reviewer": "officer", "note": "closed"},
    )
    assert closed.status_code == 200
    assert closed.json()["approval_status"] == "CLOSED"
    missing = client.get("/api/decisions/does-not-exist")
    assert missing.status_code == 404
    listing = client.get("/api/decisions")
    assert listing.status_code == 200
    assert listing.json()["count"] >= 1
