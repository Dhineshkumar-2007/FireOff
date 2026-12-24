"""Route safety API (terrain-aware A* with fire-arrival timing)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..optimization.route_safety import evaluate_route_safety
from ..schemas.route import RouteSafetyRequest, RouteSafetyResponse

router = APIRouter(prefix="/api/v1/routes", tags=["route-safety"])


@router.post("/safety", response_model=RouteSafetyResponse)
def route_safety(request: RouteSafetyRequest) -> RouteSafetyResponse:
    try:
        return evaluate_route_safety(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
