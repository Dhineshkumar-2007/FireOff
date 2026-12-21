from __future__ import annotations

from backend.app.agents.workflow import analyze, approve
from backend.app.schemas.decision import ApprovalRequest, DecisionRequest


def test_workflow_with_missing_evidence_is_degraded_not_fabricated():
    response = analyze(DecisionRequest())
    assert response.approval_status == "PENDING"
    assert any(trace.status == "DEGRADED" for trace in response.trace)
    assert response.recommendations[0].action in {"MONITOR_ONLY", "VERIFY_INCIDENT"}
    assert response.recommendations[0].human_approval_required is True
    assert "No occurrence prediction evidence supplied" in response.warnings


def test_workflow_uses_structured_evidence_and_human_gate():
    response = analyze(
        DecisionRequest(
            occurrence_predictions=[
                {
                    "cell_id": "a",
                    "latitude": 11.41,
                    "longitude": 76.695,
                    "probability": 0.9,
                    "risk_category": "CRITICAL",
                }
            ],
            incidents=[
                {
                    "incident_id": "VIIRS-1",
                    "latitude": 11.4101,
                    "longitude": 76.6951,
                    "source": "VIIRS",
                    "observed_at": "2024-01-01T00:00:00Z",
                    "route_status": "SAFE",
                    "hazard_arrival_min": 60,
                }
            ],
            teams=[
                {
                    "id": "alpha",
                    "latitude": 11.409,
                    "longitude": 76.694,
                    "capacity": 4,
                    "speed_kmh": 15,
                    "available": True,
                }
            ],
            weather={"relative_humidity": 25, "consecutive_dry_days": 18},
            terrain={"slope_deg": 17, "fuel_load_factor": 0.9, "land_cover": "eucalyptus"},
        )
    )
    assert response.risk_assessment.risk_score > 0.45
    assert response.resource_plan.assignments
    assert response.recommendations[0].assigned_resources

    approved = approve(
        ApprovalRequest(
            decision_id=response.decision_id,
            approved=True,
            reviewer="range-officer",
        )
    )
    assert approved is not None
    assert approved.approval_status == "APPROVED"
    assert approved.recommendations[0].approval_status == "APPROVED"
