"""Supervised wildfire occurrence training pipeline.

The pipeline supports real CSV datasets and an explicitly labelled synthetic
DEMO dataset. It never marks demo-trained models as validated Nilgiris models.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from ..config import settings
from ..logging_config import logger
from .evaluate import evaluate_probabilities
from .preprocessing import (
    FEATURE_COLUMNS,
    chronological_spatial_split,
    prepare_dataframe,
)

MODEL_VERSION_PREFIX = "vr-occurrence"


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
    data: dict[str, Any] = {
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
                        n_estimators=240,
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
                        n_estimators=180,
                        learning_rate=0.05,
                        max_depth=3,
                        random_state=random_state,
                    ),
                ),
            ]
        ),
    }


def train_model(
    csv_path: Path,
    output_path: Path | None = None,
    data_status: str | None = None,
    random_state: int = 42,
) -> dict[str, Any]:
    """Train, compare and persist the best occurrence classifier."""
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
    for name, model in build_candidates(random_state).items():
        model.fit(x_train[FEATURE_COLUMNS], y_train)
        probability = model.predict_proba(x_test[FEATURE_COLUMNS])[:, 1]
        comparison[name] = evaluate_probabilities(y_test, probability)
        fitted[name] = model

    # PR-AUC is the primary selection metric because fire occurrence is rare.
    def selection_score(name: str) -> float:
        metrics = comparison[name]
        return float(metrics.get("pr_auc") or metrics.get("f1") or 0.0)

    best_name = max(comparison, key=selection_score)
    trained_at = datetime.now(timezone.utc)
    version = f"{MODEL_VERSION_PREFIX}-{trained_at.strftime('%Y%m%d%H%M%S')}"
    artifact = {
        "version": version,
        "trained_at": trained_at,
        "data_status": status,
        "validated_on_nilgiris": status == "REAL_OBSERVATIONS_PROVIDED",
        "model_name": best_name,
        "model": fitted[best_name],
        "feature_columns": FEATURE_COLUMNS,
        "comparison": comparison,
        "split": split,
        "preprocessing": metadata,
        "selection_metric": "pr_auc_or_f1",
    }

    destination = output_path or settings.occurrence_model
    destination.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, destination)

    evaluation_path = settings.evaluation_report
    evaluation_path.parent.mkdir(parents=True, exist_ok=True)
    evaluation_path.write_text(
        pd.Series(
            {
                "model_version": version,
                "data_status": status,
                "validated_on_nilgiris": artifact["validated_on_nilgiris"],
                "best_model": best_name,
                "split": split,
                "preprocessing": metadata,
                "comparison": comparison,
            }
        ).to_json(indent=2),
        encoding="utf-8",
    )

    logger.info("Trained %s from %s; report written to %s", best_name, csv_path, evaluation_path)
    return artifact


def main() -> None:
    parser = argparse.ArgumentParser(description="Train the wildfire occurrence model")
    parser.add_argument("--csv", type=Path, help="Historical CSV with a binary label")
    parser.add_argument("--demo", action="store_true", help="Use the labelled synthetic DEMO dataset")
    parser.add_argument("--rows", type=int, default=600, help="Synthetic demo row count")
    parser.add_argument("--output", type=Path, default=settings.occurrence_model)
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
    artifact = train_model(csv_path, args.output, data_status=status)
    print(f"model_version={artifact['version']}")
    print(f"data_status={artifact['data_status']}")
    print(f"best_model={artifact['model_name']}")
    for name, metrics in artifact["comparison"].items():
        print(
            f"{name}: PR-AUC={metrics.get('pr_auc')} "
            f"ROC-AUC={metrics.get('roc_auc')} F1={metrics['f1']} Brier={metrics['brier_score']}"
        )


if __name__ == "__main__":
    main()
