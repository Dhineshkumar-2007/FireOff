from __future__ import annotations

import pytest

from backend.app.config import settings
from backend.app.ml import predict as predict_module


@pytest.fixture(autouse=True)
def isolated_paths(tmp_path, monkeypatch):
    settings.ensure_dirs()
    monkeypatch.setattr(settings, "incident_store", tmp_path / "incidents.jsonl")
    monkeypatch.setattr(settings, "occurrence_model", tmp_path / "occurrence_model.joblib")
    monkeypatch.setattr(settings, "evaluation_report", tmp_path / "model_evaluation.json")
    monkeypatch.setattr(settings, "decision_store", tmp_path / "decisions.json")
    monkeypatch.setattr(settings, "ingestion_status", tmp_path / "ingestion_status.json")
    predict_module._loaded_artifact = None
    predict_module._loaded_path = None
    yield
