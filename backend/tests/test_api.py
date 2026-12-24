from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.ml.train import generate_demo_dataset, train_model

client = TestClient(app)


def test_health_and_root():
    assert client.get("/api/health").status_code == 200
    assert client.get("/").json()["external_api_required"] is False


def test_model_status_without_checkpoint():
    response = client.get("/api/model/status")
    assert response.status_code == 200
    assert response.json()["model_status"] == "UNTRAINED_MODEL"


def test_prediction_api_rejects_without_model():
    response = client.post(
        "/api/prediction/occurrence",
        json={"latitude": 11.6114, "longitude": 76.4752, "temperature_c": 30},
    )
    assert response.status_code == 503
    assert "UNTRAINED_MODEL" in response.json()["detail"]


def test_prediction_api_with_demo_model(tmp_path, monkeypatch):
    from backend.app.config import settings
    from backend.app.ml import predict as predict_module

    model_path = tmp_path / "model.joblib"
    csv_path = generate_demo_dataset(tmp_path / "demo.csv", rows=180)
    train_model(csv_path, model_path, data_status="SYNTHETIC_DEMO")
    monkeypatch.setattr(settings, "occurrence_model", model_path)
    predict_module._loaded_artifact = None
    predict_module._loaded_path = None

    response = client.post(
        "/api/prediction/occurrence",
        json={
            "latitude": 11.6114,
            "longitude": 76.4752,
            "temperature_c": 32,
            "relative_humidity": 30,
            "wind_speed_kmh": 20,
            "land_cover": "eucalyptus",
            "prediction_horizon_days": 7,
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["model_status"] == "DEMO_MODEL"
    assert body["validated_on_nilgiris"] is False
    assert 0 <= body["probability"] <= 1


def test_simulation_api_labels_output_as_simulated():
    response = client.post(
        "/api/simulation/run",
        json={
            "scenarios": [
                {
                    "ignition_x": 20,
                    "ignition_y": 28,
                    "wind_speed_kmh": 20,
                    "duration_min": 20,
                }
            ]
        },
    )
    assert response.status_code == 200
    assert response.json()["data_status"] == "SIMULATED"
