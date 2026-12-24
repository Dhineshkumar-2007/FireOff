"""Mission 01 API: pipeline report, what-if scenarios and human-approved dispatch plans."""
import json
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from blackout import agents, scenario

router = APIRouter(prefix="/api/v1/mission01", tags=["mission01"])
REPORT = Path(__file__).resolve().parents[3] / "blackout" / "outputs" / "report.json"


@router.get("/report")
def report() -> dict:
    if not REPORT.exists():
        raise HTTPException(status_code=404, detail="Run `python -m blackout.run` first")
    return json.loads(REPORT.read_text())


class ScenarioIn(BaseModel):
    scenario: Literal["CAL01", "BLIND01", "BLIND02"] = "CAL01"
    engine: Literal["data_driven", "rothermel"] = "data_driven"
    ignition: int = Field(2015, ge=0, le=4095)
    wind_factor: float = Field(1.0, ge=0, le=3)
    wind_shift_deg: float = Field(0.0, ge=-180, le=180)
    moisture_factor: float = Field(1.0, ge=0.3, le=2)
    reserve: int = Field(0, ge=0, le=5)


class PlanIn(BaseModel):
    scenario: Literal["CAL01", "BLIND01", "BLIND02"] = "CAL01"
    step: int = Field(18, ge=1, le=71)
    reserve: int = Field(0, ge=0, le=5)


class DecisionIn(BaseModel):
    decision: Literal["APPROVED", "REJECTED"]
    officer: str = Field(..., min_length=1, max_length=60)


# Plain `def` endpoints run in FastAPI's thread pool, so a long run does not block the server.
@router.post("/scenario")
def run_scenario(body: ScenarioIn) -> dict:
    try:
        return scenario.run(**body.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/plan")
def make_plan(body: PlanIn) -> dict:
    return agents.plan(body.scenario, body.step, body.reserve)


@router.post("/plan/{plan_id}/decision")
def decide(plan_id: str, body: DecisionIn) -> dict:
    try:
        return agents.decide(plan_id, body.decision, body.officer)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="unknown plan") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
