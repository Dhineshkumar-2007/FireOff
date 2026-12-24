"""Versioned forecast API (`/api/v1/forecast/*`).

Provides stable contracts for occurrence prediction, model card metadata,
health and persisted evaluation. Predictions are always provenance-labelled
as MODEL_PREDICTION, separate from the provenance of the training data.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException

from ..ml.predict import (
    evaluation_summary,
    model_metadata,
    model_status,
    predict_records,
)
from ..schemas.prediction import (
    ForecastEvaluationResponse,
    ForecastHealthResponse,
    ForecastMetadataResponse,
    ForecastPredictRequest,
    ForecastPredictResponse,
)
from ..services.geo import enrich_record

router = APIRouter(prefix="/api/v1/forecast", tags=["forecast-v1"])


@router.post("/predict", response_model=ForecastPredictResponse)
def predict(request: ForecastPredictRequest) -> ForecastPredictResponse:
    records = [enrich_record(item.model_dump(mode="python")) for item in request.records]
    try:
        predictions = predict_records(records)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    status = model_status()
    return ForecastPredictResponse(
        predictions=predictions,
        model_status=status["model_status"],  # type: ignore[arg-type]
        model_version=status["model_version"],
        validated_on_nilgiris=status["validated_on_nilgiris"],
        training_data_provenance=status["data_provenance"],
        generated_at=datetime.now(timezone.utc),
        warnings=list(status.get("warnings") or []),
    )


@router.get("/metadata", response_model=ForecastMetadataResponse)
def metadata() -> ForecastMetadataResponse:
    return ForecastMetadataResponse(**model_metadata())


@router.get("/health", response_model=ForecastHealthResponse)
def forecast_health() -> ForecastHealthResponse:
    status = model_status()
    ready = status["model_status"] != "UNTRAINED_MODEL"
    return ForecastHealthResponse(
        status="ok" if ready else "degraded",
        model_status=status["model_status"],
        model_version=status["model_version"],
        data_provenance=status["data_provenance"],
        validated_on_nilgiris=status["validated_on_nilgiris"],
        checked_at=datetime.now(timezone.utc),
        warnings=list(status.get("warnings") or []),
    )


@router.get("/evaluation", response_model=ForecastEvaluationResponse)
def evaluation() -> ForecastEvaluationResponse:
    return ForecastEvaluationResponse(**evaluation_summary())
