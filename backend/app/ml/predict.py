"""Lazy model loading and inference for occurrence prediction."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from ..config import settings
from ..logging_config import logger
from .preprocessing import FEATURE_COLUMNS, data_quality_flags, feature_record_to_row

ModelArtifact = dict[str, Any]

_loaded_artifact: ModelArtifact | None = None
_loaded_path: Path | None = None


def _classify_data_status(status: str) -> str:
    """Classify dataset provenance into explicit categories.

    Returns one of: REAL_OBSERVATIONS, SYNTHETIC_DEMO, MIXED_DATA, UNKNOWN
    """
    if not status:
        return "UNKNOWN"
    s = str(status).upper()
    if "REAL" in s and "DEMO" not in s and "SYNTHETIC" not in s:
        return "REAL_OBSERVATIONS"
    if "DEMO" in s or "SYNTHETIC" in s:
        return "SYNTHETIC_DEMO"
    if "MIXED" in s:
        return "MIXED_DATA"
    return "UNKNOWN"


def load_model(force: bool = False) -> ModelArtifact | None:
    """Load the local checkpoint. Missing checkpoints are reported, not invented."""
    global _loaded_artifact, _loaded_path
    path = settings.occurrence_model
    if not force and _loaded_artifact is not None and _loaded_path == path:
        return _loaded_artifact
    if not path.exists():
        _loaded_artifact = None
        _loaded_path = None
        return None
    try:
        artifact = joblib.load(path)
        _loaded_artifact = artifact
        _loaded_path = path
        return artifact
    except Exception as exc:  # pragma: no cover - defensive checkpoint guard
        logger.exception("Could not load occurrence model from %s", path)
        _loaded_artifact = None
        _loaded_path = None
        raise RuntimeError(f"Corrupt or unsupported model checkpoint: {exc}") from exc


def model_status() -> dict[str, Any]:
    artifact = load_model()
    if artifact is None:
        return {
            "model_status": "UNTRAINED_MODEL",
            "model_version": "none",
            "trained_at": None,
            "data_status": "NO_CHECKPOINT",
            "validated_on_nilgiris": False,
            "metrics": {},
            "warnings": [
                "No trained checkpoint is installed. Run python -m backend.app.ml.train --demo "
                "for a clearly labelled DEMO model or supply a real historical CSV."
            ],
        }

    status = str(artifact.get("data_status", "UNKNOWN"))
    data_provenance = _classify_data_status(status)
    demo = data_provenance == "SYNTHETIC_DEMO"
    validated = artifact.get("validated_on_nilgiris") and data_provenance == "REAL_OBSERVATIONS"
    model_state = "DEMO_MODEL" if demo else "TRAINED_MODEL"
    comparison = artifact.get("comparison", {})
    selected = artifact.get("model_name", "")
    warnings: list[str] = []
    if demo:
        warnings.append(
            "DEMO MODEL trained on synthetic development data. Performance is not "
            "validated Nilgiris accuracy."
        )
    if not validated:
        warnings.append("No real historical validation data has been supplied.")

    return {
        "model_status": model_state,
        "model_version": artifact.get("version", "unknown"),
        "trained_at": artifact.get("trained_at"),
        "data_status": status,
        "data_provenance": data_provenance,
        "validated_on_nilgiris": validated,
        "metrics": comparison.get(selected, {}),
        "warnings": warnings,
    }


def risk_category(probability: float) -> str:
    if probability >= 0.75:
        return "CRITICAL"
    if probability >= 0.5:
        return "HIGH"
    if probability >= 0.25:
        return "MODERATE"
    return "LOW"


def predict_records(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Predict occurrence probability for normalised FeatureRecord dictionaries."""
    artifact = load_model()
    if artifact is None:
        raise RuntimeError("UNTRAINED_MODEL: no local checkpoint available")

    rows = [feature_record_to_row(record) for record in records]
    frame = pd.DataFrame(rows, columns=FEATURE_COLUMNS)
    probability = np.asarray(
        artifact["model"].predict_proba(frame[FEATURE_COLUMNS])[:, 1], dtype=float
    )
    status = model_status()
    timestamp = datetime.now(timezone.utc)
    horizon = records[0].get("prediction_horizon_days", 7) if records else 7

    outputs: list[dict[str, Any]] = []
    for index, (record, value) in enumerate(zip(records, probability)):
        value = float(np.clip(value, 0.0, 1.0))
        quality = data_quality_flags(record)
        evidence = [
            f"land_cover={record.get('land_cover') or 'other'}",
            f"dryness={record.get('vegetation_dryness') if record.get('vegetation_dryness') is not None else 'defaulted'}",
            f"wind={record.get('wind_speed_kmh') if record.get('wind_speed_kmh') is not None else 'defaulted'} km/h",
            f"horizon={record.get('prediction_horizon_days', horizon)}d",
        ]
        # Brier score is only reported as uncertainty when the checkpoint is
        # validated on real data; demo/untrained models expose None instead of
        # implying statistically supported confidence.
        uncertainty = None
        if status["model_status"] == "TRAINED_MODEL":
            brier = status.get("metrics", {}).get("brier_score")
            uncertainty = float(brier) if brier is not None else None

        outputs.append(
            {
                "probability": value,
                "risk_category": risk_category(value),
                "model_version": status["model_version"],
                "model_status": status["model_status"],
                "prediction_timestamp": timestamp,
                "prediction_horizon_days": int(record.get("prediction_horizon_days", horizon)),
                "data_quality": quality,
                "uncertainty": uncertainty,
                "evidence": evidence,
                "cell_id": record.get("cell_id") or str(index),
                "simulated_input": bool(record.get("simulated_input", False)),
                "data_provenance": status["data_provenance"],
            }
        )
    return outputs
