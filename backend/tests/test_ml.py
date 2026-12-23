from __future__ import annotations

import pandas as pd

from backend.app.ml.evaluate import evaluate_probabilities
from backend.app.ml.predict import model_status, risk_category
from backend.app.ml.preprocessing import prepare_dataframe
from backend.app.ml.train import generate_demo_dataset, train_model


def test_preprocessing_handles_missing_values_and_filters_bad_geo(tmp_path):
    frame = pd.DataFrame(
        [
            {
                "latitude": 11.6114,
                "longitude": 76.4752,
                "observed_at": "2024-01-01T00:00:00Z",
                "temperature_c": 30,
                "relative_humidity": 40,
                "wind_speed_kmh": 12,
                "land_cover": "EUCALYPTUS",
                "fire_occurred": 1,
            },
            {
                "latitude": 99,
                "longitude": 76.4752,
                "observed_at": "2024-01-02T00:00:00Z",
                "temperature_c": 28,
                "fire_occurred": 0,
            },
        ]
    )
    prepared, target, metadata = prepare_dataframe(frame)
    assert len(prepared) == 1
    assert metadata["dropped_rows"] == 1
    assert prepared.iloc[0]["land_cover_code"] == 0
    assert prepared.iloc[0]["prediction_horizon_days"] == 7
    assert target.tolist() == [1]


def test_demo_training_pipeline_and_status(tmp_path):
    csv_path = generate_demo_dataset(tmp_path / "demo.csv", rows=180)
    artifact = train_model(csv_path, tmp_path / "model.joblib", data_status="SYNTHETIC_DEMO")
    assert artifact["data_status"] == "SYNTHETIC_DEMO"
    assert artifact["validated_on_nilgiris"] is False
    assert {"precision", "recall", "f1", "brier_score"} <= set(
        artifact["comparison"][artifact["model_name"]]
    )


def test_evaluation_metrics_are_bounded():
    metrics = evaluate_probabilities([0, 1, 1, 0], [0.1, 0.8, 0.6, 0.4])
    assert 0 <= metrics["brier_score"] <= 1
    assert metrics["pr_auc"] is not None
    assert metrics["roc_auc"] is not None


def test_risk_category_boundaries():
    assert risk_category(0.1) == "LOW"
    assert risk_category(0.3) == "MODERATE"
    assert risk_category(0.6) == "HIGH"
    assert risk_category(0.9) == "CRITICAL"
    assert model_status()["model_status"] == "UNTRAINED_MODEL"
