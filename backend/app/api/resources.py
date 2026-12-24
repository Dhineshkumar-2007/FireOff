"""Deterministic resource optimization API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..optimization.allocator import optimize_resources
from ..schemas.resource import OptimizationRequest, OptimizationResponse

router = APIRouter(prefix="/api/resources", tags=["resources"])


@router.post("/optimize", response_model=OptimizationResponse)
def optimize(request: OptimizationRequest) -> OptimizationResponse:
    try:
        return optimize_resources(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
