"""VIIRS historical detection-pattern prediction API.

This model is a historical recorded-detection pattern classifier, NOT a
confirmed wildfire occurrence probability model. Its reports are retained
artifacts; the training CSV is not bundled in this checkout, so metrics are
reported with explicit provenance and threshold context instead of being
presented as independently recomputed validation.
"""

from __future__ import annotations

import json
from pathlib import Path

import joblib
import pandas as pd
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/viirs", tags=["VIIRS Detection"])

PROJECT_ROOT = Path(__file__).resolve().parents[3]
MODEL_PATH = PROJECT_ROOT / "backend" / "models" / "viirs_detection" / "viirs_detection_model.joblib"
CONFIG_PATH = PROJECT_ROOT / "backend" / "models" / "viirs_detection" / "threshold_config.json"
REPORT_PATH = PROJECT_ROOT / "backend" / "models" / "viirs_detection" / "evaluation_report.json"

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


def _load_report(path: Path) -> dict | None:
    if not path.exists():
        return None
    try:
        with open(path, "r", encoding="utf-8") as file:
            data = json.load(file)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _matrix_totals(matrix: list[list[int]]) -> dict[str, int] | None:
    try:
        tn, fp = int(matrix[0][0]), int(matrix[0][1])
        fn, tp = int(matrix[1][0]), int(matrix[1][1])
    except (IndexError, TypeError, ValueError):
        return None
    return {
        "true_negatives": tn,
        "false_positives": fp,
        "false_negatives": fn,
        "true_positives": tp,
        "positives": tp + fn,
        "negatives": tn + fp,
        "total": tn + fp + fn + tp,
    }


def _reconciliation(config: dict, report: dict | None) -> dict:
    config_threshold = config.get("evaluation_threshold", config.get("selected_threshold"))
    report_threshold = (report or {}).get("evaluation_threshold", 0.5)
    config_matrix = config.get("confusion_matrix")
    config_totals = None
    if isinstance(config_matrix, dict):
        config_matrix = [
            [config_matrix.get("true_negatives", 0), config_matrix.get("false_positives", 0)],
            [config_matrix.get("false_negatives", 0), config_matrix.get("true_positives", 0)],
        ]
    if isinstance(config_matrix, list):
        config_totals = _matrix_totals(config_matrix)
    report_totals = None
    if isinstance((report or {}).get("confusion_matrix"), list):
        report_totals = _matrix_totals(report["confusion_matrix"])
    same_split = bool(
        config_totals
        and report_totals
        and config_totals["total"] == report_totals["total"]
        and config_totals["positives"] == report_totals["positives"]
    )
    status = "RECONCILED_BY_THRESHOLD" if same_split else "NEEDS_REVIEW"
    notes = [
        f"threshold_config.json metrics are reported at threshold {config_threshold}.",
        f"evaluation_report.json metrics are reported at threshold {report_threshold}.",
        (
            "Both confusion matrices describe the same 1096-record test split "
            f"({report_totals['positives']} positives); differences reflect the operating threshold, "
            "not conflicting datasets or recomputed accuracy."
            if same_split and report_totals
            else "Confusion-matrix totals could not be reconciled from bundled reports; treat metrics as unverified."
        ),
        "Training CSV is not bundled; metrics are retained artifact reports and are not independently recomputed by the API.",
    ]
    return {
        "status": status,
        "selected_threshold": config.get("selected_threshold"),
        "config_evaluation_threshold": config_threshold,
        "report_evaluation_threshold": report_threshold,
        "same_test_split": same_split,
        "threshold_config_totals": config_totals,
        "evaluation_report_totals": report_totals,
        "notes": notes,
    }


@router.get("/status")
def viirs_status():
    try:
        _, threshold = load_viirs_model()
        with open(CONFIG_PATH, "r", encoding="utf-8") as file:
            config = json.load(file)
        report = _load_report(REPORT_PATH)
        return {
            "model": "VIIRS Detection Model",
            "status": "AVAILABLE",
            "selected_threshold": threshold,
            "prediction_target": "Historical recorded VIIRS detection pattern",
            "wildfire_probability": False,
            "provenance": "MODEL_PREDICTION",
            "artifact_provenance": "HISTORICAL",
            "reproducibility": (
                "Training dataset not bundled in this checkout; metrics are retained "
                "artifact reports, not recomputed here."
            ),
            "threshold_metrics": config,
            "evaluation_report": report,
            "reconciliation": _reconciliation(config, report or {}),
            "warning": (
                "Historical detection-pattern score only; not confirmed wildfire probability. "
                "No calibration report is bundled."
            ),
        }
    except (RuntimeError, OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/predict")
def predict_viirs(request: VIIRSPredictionRequest):
    try:
        model, threshold = load_viirs_model()
        with open(CONFIG_PATH, "r", encoding="utf-8") as file:
            config = json.load(file)
        input_df = pd.DataFrame([request.model_dump()], columns=FEATURES)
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
            "prediction_target": "Historical recorded VIIRS detection pattern",
            "wildfire_probability": False,
            "provenance": "MODEL_PREDICTION",
            "calibration": "NOT_REPORTED",
            "validated_on_nilgiris": False,
            "evaluation_metrics_at_selected_threshold": config.get("evaluation_metrics"),
            "warning": (
                "This result is a recorded-detection-pattern score, not a confirmed "
                "wildfire occurrence probability. Training data is not bundled and "
                "calibration is not reported."
            ),
        }
    except (RuntimeError, OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
