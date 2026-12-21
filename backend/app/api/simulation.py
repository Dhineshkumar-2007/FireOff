"""Fire-spread simulation API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..schemas.simulation import SimulationRequest, SimulationResponse
from ..simulation.fire_simulator import run_simulation

router = APIRouter(prefix="/api/simulation", tags=["simulation"])


@router.post("/run", response_model=SimulationResponse)
def run(request: SimulationRequest) -> SimulationResponse:
    try:
        result = run_simulation(request.model_dump(mode="python"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return SimulationResponse(**result)
