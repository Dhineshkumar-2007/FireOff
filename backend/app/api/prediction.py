"""Wildfire occurrence prediction API."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException

from ..ml.predict import model_status, predict_records
from ..schemas.prediction import (
    BatchPredictionRequest,
    BatchPredictionResponse,
    FeatureRecord,
    OccurrencePredictionResponse,
)
from ..services.geo import enrich_record

router = APIRouter(prefix="/api/prediction", tags=["prediction"])


def _predict_one(record: FeatureRecord) -> OccurrencePredictionResponse:
    payload = enrich_record(record.model_dump(mode="python"))
    try:
        result = predict_records([payload])[0]
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    status = model_status()
    return OccurrencePredictionResponse(
        **result,
        source="MODEL_PREDICTION",
        validated_on_nilgiris=status["validated_on_nilgiris"],
    )


@router.post("/occurrence", response_model=OccurrencePredictionResponse)
def occurrence(record: FeatureRecord) -> OccurrencePredictionResponse:
    return _predict_one(record)


@router.post("/occurrence/batch", response_model=BatchPredictionResponse)
def occurrence_batch(request: BatchPredictionRequest) -> BatchPredictionResponse:
    records = [enrich_record(item.model_dump(mode="python")) for item in request.records]
    try:
        predictions = predict_records(records)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    status = model_status()
    return BatchPredictionResponse(
        predictions=predictions,  # type: ignore[arg-type]
        model_status=status["model_status"],  # type: ignore[arg-type]
        model_version=status["model_version"],
        validated_on_nilgiris=status["validated_on_nilgiris"],
        generated_at=datetime.now(timezone.utc),
    )
