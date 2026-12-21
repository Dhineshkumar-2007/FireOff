"""Multi-agent decision API with explicit human approval."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..agents.workflow import analyze, approve, get_decision
from ..schemas.decision import (
    ApprovalRequest,
    DecisionRequest,
    DecisionResponse,
)

router = APIRouter(prefix="/api/decisions", tags=["decisions"])


@router.post("/analyze", response_model=DecisionResponse)
def analyze_decision(request: DecisionRequest) -> DecisionResponse:
    return analyze(request)


@router.get("/{decision_id}", response_model=DecisionResponse)
def read_decision(decision_id: str) -> DecisionResponse:
    decision = get_decision(decision_id)
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision


@router.post("/approve", response_model=DecisionResponse)
def approve_decision(request: ApprovalRequest) -> DecisionResponse:
    decision = approve(request)
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision
