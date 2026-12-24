"""Supervised wildfire occurrence training pipeline.

The pipeline supports real historical CSVs and an explicitly labelled synthetic
DEMO dataset. It never marks demo-trained models as validated Nilgiris models.
Selected models are calibrated with Platt scaling over time-ordered folds, and a
small bootstrap ensemble is stored to expose epistemic spread at inference.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import TimeSeriesSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from ..config import settings
from ..logging_config import logger
from .evaluate import bootstrap_confidence_intervals, evaluate_probabilities
from .preprocessing import (
    FEATURE_COLUMNS,
    chronological_spatial_split,
    prepare_dataframe,
)

MODEL_VERSION_PREFIX = "vr-occurrence"
BOOTSTRAP_MEMBERS = 5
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


def generate_demo_dataset(path: Path, rows: int = 600, seed: int = 42) -> Path:
    """Create a deterministic SYNTHETIC development dataset.

    The label is generated from a known formula so the pipeline is testable.
    These rows are NOT observations and must not be used as real accuracy
    evidence.
    """
    rng = np.random.default_rng(seed)
    path.parent.mkdir(parents=True, exist_ok=True)

    land_covers = np.array(["eucalyptus", "grassland", "shola", "agriculture", "other"])
    data: dict[str, list[Any]] = {
        "latitude": [],
        "longitude": [],
        "observed_at": [],
        "temperature_c": [],
        "relative_humidity": [],
        "wind_speed_kmh": [],
        "wind_direction_deg": [],
        "rainfall_mm": [],
        "consecutive_dry_days": [],
        "elevation_m": [],
        "slope_deg": [],
        "aspect_deg": [],
        "land_cover": [],
        "vegetation_index": [],
        "vegetation_dryness": [],
        "previous_fire": [],
        "historical_fire_density": [],
        "seasonal_fire_frequency": [],
        "distance_to_historical_incident_m": [],
        "prediction_horizon_days": [],
        "data_status": [],
        "fire_occurred": [],
    }

    base_time = datetime(2024, 1, 1, tzinfo=timezone.utc)
    for index in range(rows):
        lat_cell = 11.6018 + (index % 24) * 0.0014
        lon_cell = 76.4572 + ((index // 24) % 24) * 0.0014
        temperature = float(rng.normal(28, 4))
        humidity = float(np.clip(rng.normal(48, 15), 8, 98))
        wind = float(np.clip(rng.normal(14, 7), 0, 55))
        rain = float(rng.exponential(1.2))
        dry_days = float(rng.gamma(2.2, 3.0))
        slope = float(np.clip(rng.gamma(2.0, 4.5), 0, 45))
        cover = str(rng.choice(land_covers, p=[0.34, 0.3, 0.16, 0.12, 0.08]))
        dryness = float(np.clip(rng.beta(2, 2) + (0.12 if cover == "eucalyptus" else 0), 0, 1))
        elevation = float(np.clip(rng.normal(1030, 48), 900, 1210))
        history = float(rng.exponential(0.8))
        previous_fire = float(rng.binomial(1, 0.12))
        distance = float(rng.exponential(1800))

        score = (
            0.09 * temperature
            - 0.045 * humidity
            + 0.06 * wind
            - 0.22 * rain
            + 0.035 * dry_days
            + 0.02 * slope
            + 1.5 * dryness
            + 0.8 * history
            + 0.7 * previous_fire
            - 0.00013 * distance
        )
        probability = 1.0 / (1.0 + np.exp(-np.clip(score + 0.1, -12, 12)))
        label = int(rng.random() < probability)

        values = {
            "latitude": round(lat_cell + float(rng.uniform(-0.0002, 0.0002)), 6),
            "longitude": round(lon_cell + float(rng.uniform(-0.0002, 0.0002)), 6),
            "observed_at": (base_time + pd.Timedelta(hours=index * 9)).isoformat(),
            "temperature_c": round(temperature, 2),
            "relative_humidity": round(humidity, 2),
            "wind_speed_kmh": round(wind, 2),
            "wind_direction_deg": round(float(rng.uniform(0, 360)), 2),
            "rainfall_mm": round(rain, 2),
            "consecutive_dry_days": round(dry_days, 2),
            "elevation_m": round(elevation, 2),
            "slope_deg": round(slope, 2),
            "aspect_deg": round(float(rng.uniform(0, 360)), 2),
            "land_cover": cover,
            "vegetation_index": round(float(np.clip(rng.normal(0.42, 0.12), 0, 1)), 3),
            "vegetation_dryness": round(dryness, 3),
            "previous_fire": previous_fire,
            "historical_fire_density": round(history, 3),
            "seasonal_fire_frequency": round(float(rng.uniform(0, 4)), 3),
            "distance_to_historical_incident_m": round(distance, 1),
            "prediction_horizon_days": int(rng.choice([1, 3, 7, 14])),
            "data_status": "SYNTHETIC_DEMO",
            "fire_occurred": label,
        }
        for key, value in values.items():
            data[key].append(value)

    frame = pd.DataFrame(data)
    frame.to_csv(path, index=False)
    logger.info("Generated SYNTHETIC DEMO dataset at %s", path)
    return path


def build_candidates(random_state: int = 42) -> dict[str, Pipeline]:
    preprocess = ColumnTransformer(
        transformers=[
            (
                "numeric",
                Pipeline(
                    steps=[
                        ("imputer", SimpleImputer(strategy="median")),
                        ("scaler", StandardScaler()),
                    ]
                ),
                FEATURE_COLUMNS,
            )
        ]
    )
    return {
        "logistic_regression": Pipeline(
            [
                ("preprocess", preprocess),
                (
                    "classifier",
                    LogisticRegression(
                        max_iter=2000,
                        class_weight="balanced",
                        random_state=random_state,
                    ),
                ),
            ]
        ),
        "random_forest": Pipeline(
            [
                ("preprocess", preprocess),
                (
                    "classifier",
                    RandomForestClassifier(
                        n_estimators=160,
                        min_samples_leaf=3,
                        max_depth=9,
                        class_weight="balanced_subsample",
                        n_jobs=-1,
                        random_state=random_state,
                    ),
                ),
            ]
        ),
        "gradient_boosting": Pipeline(
            [
                ("preprocess", preprocess),
                (
                    "classifier",
                    GradientBoostingClassifier(
                        n_estimators=140,
                        learning_rate=0.05,
                        max_depth=3,
                        random_state=random_state,
                    ),
                ),
            ]
        ),
    }


def _fit_calibrated(
    candidate: Pipeline,
    x_train: pd.DataFrame,
    y_train: pd.Series,
) -> tuple[CalibratedClassifierCV | None, str, str | None]:
    """Platt-scale a candidate on time-ordered internal folds.

    Calibration never sees the held-out test split. If the folds cannot be
    formed (too few rows or one-class folds) the uncalibrated pipeline is kept
    and the limitation is recorded explicitly.
    """
    if len(x_train) < 30 or y_train.nunique() < 2:
        return None, "uncalibrated_insufficient_rows", "too_few_training_rows_for_calibration"
    splits = min(3, max(2, len(x_train) // 40))
    try:
        calibrator = CalibratedClassifierCV(
            estimator=clone(candidate),
            method="sigmoid",
            cv=TimeSeriesSplit(n_splits=splits),
        )
        calibrator.fit(x_train, y_train)
        return calibrator, "sigmoid_platt_timeseries_cv", None
    except Exception as exc:  # pragma: no cover - depends on fold class balance
        logger.warning("Calibration failed for candidate: %s", exc)
        return None, "uncalibrated_calibration_failed", f"calibration_failed:{type(exc).__name__}"


def _fit_bootstrap_ensemble(
    fitted_base: Pipeline,
    x_train: pd.DataFrame,
    y_train: pd.Series,
    random_state: int,
) -> list[Pipeline]:
    """Return bootstrap member models (including the full-data fit)."""
    members: list[Pipeline] = [fitted_base]
    for member in range(1, BOOTSTRAP_MEMBERS):
        rng = np.random.default_rng(random_state + member * 97)
        indices = rng.integers(0, len(x_train), len(x_train))
        sample_y = y_train.iloc[indices].reset_index(drop=True)
        if sample_y.nunique() < 2:
            continue
        model = clone(fitted_base)
        try:
            model.fit(x_train.iloc[indices].reset_index(drop=True), sample_y)
            members.append(model)
        except Exception as exc:  # pragma: no cover - defensive
            logger.warning("Skipping bootstrap member %s: %s", member, exc)
    return members


def train_model(
    csv_path: Path,
    output_path: Path | None = None,
    data_status: str | None = None,
    random_state: int = 42,
    validate_on_nilgiris: bool = False,
) -> dict[str, Any]:
    """Train, compare and persist the best calibrated occurrence classifier."""
    frame = pd.read_csv(csv_path)
    if "data_status" in frame.columns:
        observed_statuses = sorted(set(frame["data_status"].astype(str)))
        inferred_status = "SYNTHETIC_DEMO" if any(
            "DEMO" in status.upper() or "SYNTHETIC" in status.upper()
            for status in observed_statuses
        ) else "REAL_OBSERVATIONS_PROVIDED"
    else:
        inferred_status = "UNLABELED_DATA_STATUS"
    status = data_status or inferred_status
    provenance_class = _classify_data_status(status)

    prepared, target, metadata = prepare_dataframe(frame)
    if target is None:
        raise ValueError(
            "CSV needs a binary target column: fire_occurred, occurred, fire or target"
        )
    if target.nunique() < 2:
        raise ValueError("Training requires both positive and negative examples")

    x_train, x_test, y_train, y_test, split = chronological_spatial_split(
        prepared, target, metadata
    )

    comparison: dict[str, Any] = {}
    fitted: dict[str, Pipeline] = {}
    calibrated_models: dict[str, CalibratedClassifierCV | None] = {}
    calibration_meta: dict[str, Any] = {}
    raw_probabilities: dict[str, np.ndarray] = {}

    for name, model in build_candidates(random_state).items():
        model.fit(x_train[FEATURE_COLUMNS], y_train)
        raw_p = np.asarray(model.predict_proba(x_test[FEATURE_COLUMNS])[:, 1], dtype=float)
        raw_probabilities[name] = raw_p
        raw_metrics = evaluate_probabilities(y_test, raw_p)
        fitted[name] = model

        calibrator, method, note = _fit_calibrated(model, x_train, y_train)
        if calibrator is not None:
            calibrated_p = np.asarray(
                calibrator.predict_proba(x_test[FEATURE_COLUMNS])[:, 1], dtype=float
            )
            metrics = evaluate_probabilities(y_test, calibrated_p)
            final_p = calibrated_p
        else:
            metrics = dict(raw_metrics)
            final_p = raw_p
        metrics["calibration_method"] = method
        metrics["brier_score_uncalibrated"] = raw_metrics["brier_score"]
        metrics["bootstrap_ci"] = bootstrap_confidence_intervals(y_test, final_p)
        if note:
            metrics["calibration_note"] = note
        comparison[name] = metrics
        calibrated_models[name] = calibrator
        calibration_meta[name] = {
            "method": method,
            "note": note,
            "fitted": calibrator is not None,
        }

    # PR-AUC is the primary selection metric because fire occurrence is rare.
    # A small deterministic tie-break on F1 then ROC-AUC keeps selection stable.
    def selection_score(name: str) -> tuple[float, float, float]:
        metrics = comparison[name]
        return (
            float(metrics.get("pr_auc") or 0.0),
            float(metrics.get("f1") or 0.0),
            float(metrics.get("roc_auc") or 0.0),
        )

    best_name = max(comparison, key=selection_score)
    primary_model = calibrated_models[best_name] or fitted[best_name]
    ensemble = _fit_bootstrap_ensemble(fitted[best_name], x_train, y_train, random_state)

    validated_on_nilgiris = bool(
        validate_on_nilgiris and provenance_class == "REAL_OBSERVATIONS"
    )
    trained_at = datetime.now(timezone.utc)
    version = f"{MODEL_VERSION_PREFIX}-{trained_at.strftime('%Y%m%d%H%M%S')}"
    data_provenance = (
        "SYNTHETIC_DEMO"
        if provenance_class == "SYNTHETIC_DEMO"
        else "HISTORICAL" if provenance_class == "REAL_OBSERVATIONS" else "UNKNOWN"
    )
    warnings: list[str] = []
    if provenance_class == "SYNTHETIC_DEMO":
        warnings.append(
            "SYNTHETIC_DEMO training data: metrics measure recovery of a synthetic "
            "label formula, not real Nilgiris fire predictability."
        )
    if not validated_on_nilgiris:
        warnings.append(
            "Not validated on real Nilgiris historical fire observations; do not "
            "present probabilities as confirmed fire risk."
        )
    calibration_info = calibration_meta[best_name]
    model_card = {
        "model_name": best_name,
        "model_version": version,
        "intended_use": (
            "Screening-level relative occurrence likelihood for 1-14 day horizons "
            "inside the Mudumalai-04 sector as one input to human-reviewed planning."
        ),
        "not_intended_for": [
            "Autonomous dispatch or evacuation orders",
            "Confirmed fire detection (use active-fire observations)",
            "Operational use without local validation",
        ],
        "target": "fire_occurred (binary occurrence within prediction_horizon_days)",
        "features": list(FEATURE_COLUMNS),
        "data_status": status,
        "data_provenance": data_provenance,
        "validated_on_nilgiris": validated_on_nilgiris,
        "training_rows": int(len(x_train)),
        "validation_rows": int(len(x_test)),
        "split": split,
        "selection_metric": "pr_auc_then_f1_then_roc_auc",
        "calibration": calibration_info,
        "uncertainty_method": (
            f"bootstrap_ensemble_std ({len(ensemble)} member models)"
            if len(ensemble) > 1
            else "unavailable"
        ),
        "risk_thresholds": RISK_THRESHOLDS,
        "metrics": comparison[best_name],
        "limitations": [
            "Occurrence model does not simulate spread; use the simulation module for progression.",
            "Calibration is internal (time-ordered folds); external validation on Nilgiris data is absent unless explicitly recorded.",
            "Uncertainty is ensemble spread, not a frequentist confidence interval.",
            "Synthetic demo data has a deterministic label formula and therefore optimistic metrics.",
        ],
        "warnings": warnings,
        "evaluation_notes": {
            "bootstrap_ci": "Deterministic percentile bootstrap on held-out split.",
            "calibration": "Platt/sigmoid scaling fitted on time-ordered training folds.",
            "external_validation": "Absent unless validated_on_nilgiris is true.",
        },
        "library_versions": {
            "scikit_learn": sklearn.__version__,
            "numpy": np.__version__,
            "pandas": pd.__version__,
        },
    }
    artifact = {
        "version": version,
        "trained_at": trained_at,
        "data_status": status,
        "data_provenance": data_provenance,
        "validated_on_nilgiris": validated_on_nilgiris,
        "model_name": best_name,
        "model": primary_model,
        "base_model": fitted[best_name],
        "ensemble": ensemble,
        "feature_columns": FEATURE_COLUMNS,
        "comparison": comparison,
        "raw_comparison": {
            name: evaluate_probabilities(y_test, probs)
            for name, probs in raw_probabilities.items()
        },
        "split": split,
        "preprocessing": metadata,
        "selection_metric": "pr_auc_then_f1_then_roc_auc",
        "calibration": calibration_info,
        "risk_thresholds": RISK_THRESHOLDS,
        "model_card": model_card,
        "warnings": warnings,
    }

    destination = output_path or settings.occurrence_model
    destination.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, destination)

    evaluation_path = settings.evaluation_report
    evaluation_path.parent.mkdir(parents=True, exist_ok=True)
    evaluation_payload = {
        "model_version": version,
        "trained_at": trained_at.isoformat(),
        "data_status": status,
        "data_provenance": data_provenance,
        "validated_on_nilgiris": validated_on_nilgiris,
        "best_model": best_name,
        "split": split,
        "preprocessing": metadata,
        "calibration": calibration_info,
        "comparison": comparison,
        "raw_comparison": artifact["raw_comparison"],
        "model_card": model_card,
        "warnings": warnings,
    }
    evaluation_path.write_text(
        pd.Series(evaluation_payload).to_json(indent=2), encoding="utf-8"
    )

    logger.info("Trained %s from %s; report written to %s", best_name, csv_path, evaluation_path)
    return artifact


def main() -> None:
    parser = argparse.ArgumentParser(description="Train the wildfire occurrence model")
    parser.add_argument("--csv", type=Path, help="Historical CSV with a binary label")
    parser.add_argument("--demo", action="store_true", help="Use the labelled synthetic DEMO dataset")
    parser.add_argument("--rows", type=int, default=600, help="Synthetic demo row count")
    parser.add_argument("--output", type=Path, default=settings.occurrence_model)
    parser.add_argument(
        "--validated-nilgiris",
        action="store_true",
        help="Assert that supplied real CSV has been externally validated on Nilgiris data",
    )
    args = parser.parse_args()

    settings.ensure_dirs()
    if args.csv:
        csv_path = args.csv
        status = None
    else:
        csv_path = settings.data_dir / "demo_fire_occurrences.csv"
        if args.demo or not csv_path.exists():
            generate_demo_dataset(csv_path, rows=args.rows)
        status = "SYNTHETIC_DEMO"
    artifact = train_model(
        csv_path,
        args.output,
        data_status=status,
        validate_on_nilgiris=args.validated_nilgiris,
    )
    print(f"model_version={artifact['version']}")
    print(f"data_status={artifact['data_status']}")
    print(f"validated_on_nilgiris={artifact['validated_on_nilgiris']}")
    print(f"best_model={artifact['model_name']}")
    for name, metrics in artifact["comparison"].items():
        print(
            f"{name}: PR-AUC={metrics.get('pr_auc')} "
            f"ROC-AUC={metrics.get('roc_auc')} F1={metrics['f1']} "
            f"Brier={metrics['brier_score']} calibration={metrics.get('calibration_method')}"
        )


if __name__ == "__main__":
    main()
