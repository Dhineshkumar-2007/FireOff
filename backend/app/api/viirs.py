
"""VIIRS historical detection-pattern prediction API."""

from __future__ import annotations

import json
from pathlib import Path

import joblib
import pandas as pd

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field


router = APIRouter(
    prefix="/api/viirs",
    tags=["VIIRS Detection"]
)

PROJECT_ROOT = Path(__file__).resolve().parents[3]

MODEL_PATH = (
    PROJECT_ROOT / "backend" / "models"
    / "viirs_detection" / "viirs_detection_model.joblib"
)

CONFIG_PATH = (
    PROJECT_ROOT / "backend" / "models"
    / "viirs_detection" / "threshold_config.json"
)

FEATURES = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year",
]


class VIIRSPredictionRequest(BaseModel):
    temperature_c: float = Field(ge=-50, le=60)
    temperature_max_c: float = Field(ge=-50, le=60)
    relative_humidity: float = Field(ge=0, le=100)
    rainfall_mm: float = Field(ge=0, le=1000)
    wind_speed_kmh: float = Field(ge=0, le=300)
    month: int = Field(ge=1, le=12)
    day_of_year: int = Field(ge=1, le=366)


def load_viirs_model():
    if not MODEL_PATH.exists():
        raise RuntimeError("VIIRS model file was not found.")

    if not CONFIG_PATH.exists():
        raise RuntimeError("VIIRS threshold configuration was not found.")

    model = joblib.load(MODEL_PATH)

    with open(CONFIG_PATH, "r", encoding="utf-8") as file:
        config = json.load(file)

    threshold = float(config["selected_threshold"])

    if not 0 <= threshold <= 1:
        raise RuntimeError("Invalid VIIRS threshold configuration.")

    return model, threshold


@router.get("/status")
def viirs_status():
    try:
        _, threshold = load_viirs_model()

        return {
            "model": "VIIRS Detection Model",
            "status": "AVAILABLE",
            "selected_threshold": threshold,
            "prediction_target": (
                "Historical recorded VIIRS detection pattern"
            ),
            "wildfire_probability": False,
        }

    except (RuntimeError, OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(
            status_code=503,
            detail=str(exc)
        ) from exc


@router.post("/predict")
def predict_viirs(request: VIIRSPredictionRequest):
    try:
        model, threshold = load_viirs_model()

        input_data = request.model_dump()

        input_df = pd.DataFrame(
            [input_data],
            columns=FEATURES
        )

        score = float(model.predict_proba(input_df)[0][1])

        prediction = int(score >= threshold)

        return {
            "prediction": prediction,
            "detection_score": round(score, 4),
            "detection_score_percent": round(score * 100, 2),
            "selected_threshold": threshold,
            "result": (
                "RECORDED_VIIRS_DETECTION_PATTERN"
                if prediction == 1
                else "NO_RECORDED_VIIRS_DETECTION_PATTERN"
            ),
            "prediction_target": (
                "Historical recorded VIIRS detection pattern"
            ),
            "wildfire_probability": False,
            "warning": (
                "This result is not a confirmed wildfire "
                "occurrence probability."
            ),
        }

    except (RuntimeError, OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(
            status_code=503,
            detail=str(exc)
        ) from exc
