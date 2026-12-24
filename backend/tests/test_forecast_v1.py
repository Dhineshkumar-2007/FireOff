from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.ml import predict as predict_module
from backend.app.ml.train import generate_demo_dataset, train_model

client = TestClient(app)


def test_forecast_v1_endpoints_without_checkpoint_are_honest():
    health = client.get("/api/v1/forecast/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "degraded"
    assert body["model_status"] == "UNTRAINED_MODEL"
    assert body["data_provenance"] == "UNKNOWN"

    metadata = client.get("/api/v1/forecast/metadata")
    assert metadata.status_code == 200
    meta = metadata.json()
    assert meta["model_status"] == "UNTRAINED_MODEL"
    assert meta["model_card"] is None
    assert meta["provenance"]
    assert "checkpoint" in " ".join(meta["warnings"])

    evaluation = client.get("/api/v1/forecast/evaluation")
    assert evaluation.status_code == 200
    assert evaluation.json()["status"] == "NO_EVALUATION_REPORT"

    prediction = client.post(
        "/api/v1/forecast/predict",
        json={"record": {"latitude": 11.6114, "longitude": 76.4752}},
    )
    assert prediction.status_code == 503


def test_forecast_v1_train_demo_model_and_expose_metadata_and_predictions(tmp_path, monkeypatch):
    from backend.app.config import settings

    csv_path = generate_demo_dataset(tmp_path / "demo.csv", rows=200)
    model_path = tmp_path / "model.joblib"
    artifact = train_model(
        csv_path,
        model_path,
        data_status="SYNTHETIC_DEMO",
        random_state=7,
    )
    monkeypatch.setattr(settings, "occurrence_model", model_path)
    predict_module._loaded_artifact = None
    predict_module._loaded_path = None

    assert artifact["model_card"]["data_provenance"] == "SYNTHETIC_DEMO"
    assert artifact["validated_on_nilgiris"] is False
    selected_metrics = artifact["comparison"][artifact["model_name"]]
    assert selected_metrics["bootstrap_ci"] is not None
    assert "brier_score_uncalibrated" in selected_metrics
    assert selected_metrics["calibration_method"].startswith(("sigmoid", "uncalibrated"))

    health = client.get("/api/v1/forecast/health")
    assert health.status_code == 200
    health_body = health.json()
    assert health_body["status"] == "ok"
    assert health_body["model_status"] == "DEMO_MODEL"
    assert health_body["validated_on_nilgiris"] is False
    assert health_body["data_provenance"] == "SYNTHETIC_DEMO"

    metadata = client.get("/api/v1/forecast/metadata")
    meta = metadata.json()
    assert meta["model_status"] == "DEMO_MODEL"
    assert meta["model_card"]["data_provenance"] == "SYNTHETIC_DEMO"
    assert meta["model_card"]["validated_on_nilgiris"] is False
    assert meta["provenance"]["training_data_provenance"] == "SYNTHETIC_DEMO"
    assert "limitations" in meta["model_card"]
    assert "calibration" in meta["model_card"]

    evaluation = client.get("/api/v1/forecast/evaluation")
    assert evaluation.status_code == 200
    evaluation_body = evaluation.json()
    assert evaluation_body["status"] == "AVAILABLE"
    assert evaluation_body["evaluation_provenance"] == "SYNTHETIC_DEMO"
    assert evaluation_body["report"]["best_model"] == artifact["model_name"]
    assert evaluation_body["report"]["validated_on_nilgiris"] is False

    response = client.post(
        "/api/v1/forecast/predict",
        json={
            "record": {
                "latitude": 11.6114,
                "longitude": 76.4752,
                "temperature_c": 33,
                "relative_humidity": 25,
                "wind_speed_kmh": 22,
                "land_cover": "eucalyptus",
                "vegetation_dryness": 0.8,
                "prediction_horizon_days": 7,
            }
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["model_status"] == "DEMO_MODEL"
    assert body["validated_on_nilgiris"] is False
    assert body["training_data_provenance"] == "SYNTHETIC_DEMO"
    assert body["warnings"]
    prediction = body["predictions"][0]
    assert 0 <= prediction["probability"] <= 1
    assert prediction["data_provenance"] == "MODEL_PREDICTION"
    assert prediction["training_data_provenance"] == "SYNTHETIC_DEMO"
    assert prediction["validated_on_nilgiris"] is False
    assert prediction["uncertainty"] is not None
    assert 0 <= prediction["uncertainty"] <= 0.5
    assert prediction["ensemble_members"] >= 2
    assert prediction["prediction_interval"] is not None
    assert prediction["evidence"]


def test_forecast_v1_rejects_empty_request():
    response = client.post("/api/v1/forecast/predict", json={"records": []})
    assert response.status_code == 422
