"""Model status API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from ..ml.predict import model_status
from ..schemas.prediction import ModelStatusResponse

router = APIRouter(prefix="/api/model", tags=["model"])


@router.get("/status", response_model=ModelStatusResponse)
def get_model_status() -> ModelStatusResponse:
    status = model_status()
    if status["model_status"] == "UNTRAINED_MODEL":
        # A truthful 200 response; the status field carries the important state.
        return ModelStatusResponse(**status)
    return ModelStatusResponse(**status)
