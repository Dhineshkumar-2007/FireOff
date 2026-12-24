"""Multi-agent decision API with explicit, auditable human approval gates."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from ..agents.workflow import (
    analyze,
    approve,
    close_decision,
    get_decision,
    list_decisions,
    modify,
    report_execution,
)
from ..schemas.decision import (
    ApprovalRequest,
    CloseRequest,
    DecisionListResponse,
    DecisionRequest,
    DecisionResponse,
    ExecutionReportRequest,
    ModifyRequest,
)

router = APIRouter(prefix="/api/decisions", tags=["decisions"])


@router.get("", response_model=DecisionListResponse)
def list_all(limit: int = Query(default=50, ge=1, le=200)) -> DecisionListResponse:
    items = list_decisions(limit)
    return DecisionListResponse(decisions=items, count=len(items))


@router.post("/analyze", response_model=DecisionResponse)
def analyze_decision(request: DecisionRequest) -> DecisionResponse:
    return analyze(request)


@router.get("/{decision_id}", response_model=DecisionResponse)
def read_decision(decision_id: str) -> DecisionResponse:
    decision = get_decision(decision_id)
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision


@router.get("/{decision_id}/history", response_model=DecisionResponse)
def read_decision_history(decision_id: str) -> DecisionResponse:
    decision = get_decision(decision_id)
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision


@router.post("/approve", response_model=DecisionResponse)
def approve_decision(request: ApprovalRequest) -> DecisionResponse:
    try:
        decision = approve(request)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision


@router.post("/modify", response_model=DecisionResponse)
def modify_decision(request: ModifyRequest) -> DecisionResponse:
    try:
        decision = modify(request)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision


@router.post("/report-execution", response_model=DecisionResponse)
def report_decision_execution(request: ExecutionReportRequest) -> DecisionResponse:
    try:
        decision = report_execution(request)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision


@router.post("/close", response_model=DecisionResponse)
def close_decided(request: CloseRequest) -> DecisionResponse:
    try:
        decision = close_decision(request)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not decision:
        raise HTTPException(status_code=404, detail="Decision not found")
    return decision
