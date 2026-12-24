"""Lazy model loading, metadata and inference for occurrence prediction."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from ..config import settings
from ..logging_config import logger
from .preprocessing import (
    FEATURE_COLUMNS,
    data_quality_flags,
    feature_record_to_row,
)

ModelArtifact = dict[str, Any]

_loaded_artifact: ModelArtifact | None = None
_loaded_path: Path | None = None

RISK_THRESHOLDS = {"MODERATE": 0.25, "HIGH": 0.5, "CRITICAL": 0.75}


def _classify_data_status(status: str) -> str:
    """Classify dataset provenance into explicit categories."""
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


def _dataset_provenance(artifact: ModelArtifact) -> str:
    explicit = artifact.get("data_provenance")
    if explicit:
        return str(explicit)
    classified = _classify_data_status(str(artifact.get("data_status", "")))
    if classified == "SYNTHETIC_DEMO":
        return "SYNTHETIC_DEMO"
    if classified == "REAL_OBSERVATIONS":
        return "HISTORICAL"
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
            "model_name": None,
            "trained_at": None,
            "data_status": "NO_CHECKPOINT",
            "data_provenance": "UNKNOWN",
            "validated_on_nilgiris": False,
            "metrics": {},
            "calibration": {},
            "uncertainty_method": "unavailable",
            "training_rows": 0,
            "validation_rows": 0,
            "risk_thresholds": RISK_THRESHOLDS,
            "limitations": [
                "No trained checkpoint is installed; occurrence probabilities cannot be produced."
            ],
            "warnings": [
                "No trained checkpoint is installed. Run python -m backend.app.ml.train --demo "
                "for a clearly labelled DEMO model or supply a real historical CSV."
            ],
        }

    status = str(artifact.get("data_status", "UNKNOWN"))
    data_provenance = _dataset_provenance(artifact)
    demo = data_provenance == "SYNTHETIC_DEMO"
    validated = bool(
        artifact.get("validated_on_nilgiris") and data_provenance == "HISTORICAL"
    )
    model_state = "DEMO_MODEL" if demo else "TRAINED_MODEL"
    comparison = artifact.get("comparison", {})
    selected = artifact.get("model_name", "")
    split = artifact.get("split", {})
    model_card = artifact.get("model_card", {}) or {}
    warnings: list[str] = list(artifact.get("warnings") or [])
    if demo and not any("SYNTHETIC" in item.upper() for item in warnings):
        warnings.append(
            "DEMO MODEL trained on synthetic development data. Performance is not "
            "validated Nilgiris accuracy."
        )
    if not validated and not any("validated" in item.lower() for item in warnings):
        warnings.append("No real historical validation data has been supplied.")

    calibration = artifact.get("calibration") or model_card.get("calibration") or {}
    uncertainty_method = (
        model_card.get("uncertainty_method")
        or (
            f"bootstrap_ensemble_std ({len(artifact.get('ensemble') or [])} members)"
            if len(artifact.get("ensemble") or []) > 1
            else "unavailable"
        )
    )
    metrics = dict(comparison.get(selected, {}))
    if metrics:
        metrics.setdefault("pr_auc", artifact.get("raw_comparison", {}).get(selected, {}).get("pr_auc"))
        metrics.setdefault("roc_auc", artifact.get("raw_comparison", {}).get(selected, {}).get("roc_auc"))

    return {
        "model_status": model_state,
        "model_version": artifact.get("version", "unknown"),
        "model_name": selected or None,
        "trained_at": artifact.get("trained_at"),
        "data_status": status,
        "data_provenance": data_provenance,
        "validated_on_nilgiris": validated,
        "metrics": metrics,
        "calibration": calibration,
        "uncertainty_method": uncertainty_method,
        "training_rows": int(split.get("train_rows", 0) or 0),
        "validation_rows": int(split.get("test_rows", 0) or 0),
        "risk_thresholds": artifact.get("risk_thresholds", RISK_THRESHOLDS),
        "limitations": list(model_card.get("limitations") or []),
        "warnings": warnings,
    }


def model_metadata() -> dict[str, Any]:
    """Return a model-card style metadata payload with explicit provenance."""
    artifact = load_model()
    if artifact is None:
        return {
            "model_status": "UNTRAINED_MODEL",
            "provenance": {"provenance": "UNKNOWN", "description": "No local checkpoint."},
            "model_version": "none",
            "model_card": None,
            "feature_names": list(FEATURE_COLUMNS),
            "risk_thresholds": RISK_THRESHOLDS,
            "warnings": model_status()["warnings"],
        }
    status = model_status()
    card = dict(artifact.get("model_card") or {})
    card.setdefault("model_version", status["model_version"])
    card.setdefault("model_name", status.get("model_name"))
    card.setdefault("features", artifact.get("feature_columns", FEATURE_COLUMNS))
    card.setdefault("calibration", status["calibration"])
    card.setdefault("uncertainty_method", status["uncertainty_method"])
    card.setdefault("data_status", status["data_status"])
    card.setdefault("validated_on_nilgiris", status["validated_on_nilgiris"])
    card.setdefault("warnings", status["warnings"])
    card.setdefault("limitations", status["limitations"])
    card.setdefault("risk_thresholds", status["risk_thresholds"])
    card["metrics"] = status["metrics"]
    return {
        "model_status": status["model_status"],
        "provenance": {
            "provenance": "SYNTHETIC_DEMO" if status["data_provenance"] == "SYNTHETIC_DEMO" else "MODEL_PREDICTION",
            "training_data_provenance": status["data_provenance"],
            "description": "Model output; training data provenance is reported separately.",
        },
        "model_version": status["model_version"],
        "model_card": card,
        "feature_names": artifact.get("feature_columns", FEATURE_COLUMNS),
        "risk_thresholds": status["risk_thresholds"],
        "warnings": status["warnings"],
    }


def evaluation_summary() -> dict[str, Any]:
    """Read the persisted evaluation report without inventing metrics."""
    path = settings.evaluation_report
    if not path.exists():
        return {
            "status": "NO_EVALUATION_REPORT",
            "path": str(path),
            "report": None,
            "warnings": [
                "No evaluation report file exists. Train the model before requesting metrics."
            ],
        }
    try:
        import json

        report = json.loads(path.read_text(encoding="utf-8"))
        return {
            "status": "AVAILABLE",
            "path": str(path),
            "report": report,
            "evaluation_provenance": (
                "SYNTHETIC_DEMO"
                if "SYNTHETIC" in str(report.get("data_status", "")).upper()
                or "DEMO" in str(report.get("data_status", "")).upper()
                else "HISTORICAL"
            ),
            "warnings": list(report.get("warnings") or []),
        }
    except Exception as exc:
        logger.exception("Could not read evaluation report %s", path)
        return {
            "status": "EVALUATION_REPORT_UNREADABLE",
            "path": str(path),
            "report": None,
            "warnings": [f"Evaluation report could not be parsed: {exc}"],
        }


def risk_category(probability: float) -> str:
    if probability >= 0.75:
        return "CRITICAL"
    if probability >= 0.5:
        return "HIGH"
    if probability >= 0.25:
        return "MODERATE"
    return "LOW"


def _ensemble_spread(artifact: ModelArtifact, frame: pd.DataFrame) -> tuple[np.ndarray | None, int]:
    members = artifact.get("ensemble") or []
    if len(members) < 2:
        return None, len(members)
    member_probabilities = []
    for member in members:
        try:
            values = member.predict_proba(frame[FEATURE_COLUMNS])[:, 1]
            member_probabilities.append(np.asarray(values, dtype=float))
        except Exception as exc:  # pragma: no cover - defensive
            logger.warning("Skipping ensemble member during inference: %s", exc)
    if len(member_probabilities) < 2:
        return None, len(member_probabilities)
    stacked = np.vstack(member_probabilities)
    return np.clip(stacked.std(axis=0, ddof=0), 0.0, 0.5), len(member_probabilities)


def _top_feature_evidence(artifact: ModelArtifact, record: dict[str, Any]) -> list[str]:
    """Human-readable evidence strings derived from supplied feature values."""
    row = feature_record_to_row(record)
    parts = [
        f"land_cover={record.get('land_cover') or 'other'}",
        f"temperature_c={row['temperature_c']}",
        f"relative_humidity={row['relative_humidity']}",
        f"wind_speed_kmh={row['wind_speed_kmh']}",
        f"vegetation_dryness={row['vegetation_dryness']}",
        f"consecutive_dry_days={row['consecutive_dry_days']}",
        f"horizon={int(row['prediction_horizon_days'])}d",
    ]
    calibration = artifact.get("calibration") or {}
    parts.append(f"calibration={calibration.get('method', 'uncalibrated_or_unknown')}")
    return parts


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
    spread, member_count = _ensemble_spread(artifact, frame)
    status = model_status()
    timestamp = datetime.now(timezone.utc)
    horizon = records[0].get("prediction_horizon_days", 7) if records else 7
    thresholds = artifact.get("risk_thresholds", RISK_THRESHOLDS)

    outputs: list[dict[str, Any]] = []
    for index, (record, value) in enumerate(zip(records, probability)):
        value = float(np.clip(value, 0.0, 1.0))
        quality = data_quality_flags(record)
        uncertainty = round(float(spread[index]), 4) if spread is not None else None
        if uncertainty is not None:
            low = round(max(0.0, value - 1.96 * uncertainty), 4)
            high = round(min(1.0, value + 1.96 * uncertainty), 4)
            interval = [low, high]
        else:
            interval = None

        outputs.append(
            {
                "probability": round(value, 4),
                "risk_category": risk_category(value),
                "model_version": status["model_version"],
                "model_status": status["model_status"],
                "prediction_timestamp": timestamp,
                "prediction_horizon_days": int(record.get("prediction_horizon_days", horizon)),
                "data_quality": quality,
                "uncertainty": uncertainty,
                "uncertainty_method": status["uncertainty_method"],
                "prediction_interval": interval,
                "evidence": _top_feature_evidence(artifact, record),
                "cell_id": record.get("cell_id") or str(index),
                "simulated_input": bool(record.get("simulated_input", False)),
                "data_provenance": "MODEL_PREDICTION",
                "training_data_provenance": status["data_provenance"],
                "validated_on_nilgiris": status["validated_on_nilgiris"],
                "risk_thresholds": thresholds,
                "ensemble_members": member_count,
            }
        )
    return outputs
