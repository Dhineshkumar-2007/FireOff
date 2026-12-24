"""Environment-based configuration for the FireOff backend."""

from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _csv_paths(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


class Settings:
    """Small settings object; avoids adding pydantic-settings as a dependency."""

    def __init__(self) -> None:
        self.environment = os.getenv("FIREOFF_ENV", "development")
        self.log_level = os.getenv("FIREOFF_LOG_LEVEL", "INFO").upper()
        self.data_dir = Path(os.getenv("FIREOFF_DATA_DIR", BACKEND_DIR / "data"))
        self.models_dir = Path(os.getenv("FIREOFF_MODELS_DIR", BACKEND_DIR / "models"))
        self.incident_store = Path(
            os.getenv("FIREOFF_INCIDENT_STORE", self.data_dir / "incidents.jsonl")
        )
        self.occurrence_model = Path(
            os.getenv("FIREOFF_OCCURRENCE_MODEL", self.models_dir / "occurrence_model.joblib")
        )
        self.evaluation_report = Path(
            os.getenv("FIREOFF_EVALUATION_REPORT", self.data_dir / "model_evaluation.json")
        )
        self.decision_store = Path(
            os.getenv("FIREOFF_DECISION_STORE", self.data_dir / "decisions.json")
        )
        self.ingestion_status = Path(
            os.getenv("FIREOFF_INGESTION_STATUS", self.data_dir / "ingestion_status.json")
        )
        # Live ingestion is opt-in. Without credentials the adapters report
        # NOT_CONFIGURED instead of inventing observations.
        self.firms_map_key = os.getenv("FIRMS_MAP_KEY", "").strip()
        self.firms_sources = _csv_paths(
            os.getenv("FIREOFF_FIRMS_SOURCES", "VIIRS_SNPP_NRT,MODIS_NRT")
        )
        self.fsi_feed_url = os.getenv("FIREOFF_FSI_FEED_URL", "").strip()
        self.fsi_feed_token = os.getenv("FIREOFF_FSI_FEED_TOKEN", "").strip()
        self.live_ingestion_enabled = os.getenv("FIREOFF_LIVE_INGESTION", "0") == "1"
        self.ingestion_interval_min = float(
            os.getenv("FIREOFF_INGESTION_INTERVAL_MIN", "15")
        )
        self.http_timeout_seconds = float(os.getenv("FIREOFF_HTTP_TIMEOUT", "10"))
        self.http_max_retries = int(os.getenv("FIREOFF_HTTP_RETRIES", "2"))
        self.firms_days = int(os.getenv("FIREOFF_FIRMS_DAYS", "1"))
        self.cors_origins = _csv_paths(
            os.getenv(
                "FIREOFF_CORS_ORIGINS",
                "http://localhost:5173,http://127.0.0.1:5173,"
                "http://localhost:5174,http://127.0.0.1:5174,"
                "http://localhost:4173,http://127.0.0.1:4173",
            )
        )
        self.cors_origin_regex = os.getenv(
            "FIREOFF_CORS_ORIGIN_REGEX",
            r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
        ).strip()
        self.sector_name = os.getenv("FIREOFF_SECTOR_NAME", "Mudumalai-04")
        self.sector_bbox = {
            "min_lat": float(os.getenv("FIREOFF_MIN_LAT", "11.601")),
            "max_lat": float(os.getenv("FIREOFF_MAX_LAT", "11.637")),
            "min_lon": float(os.getenv("FIREOFF_MIN_LON", "76.4564")),
            "max_lon": float(os.getenv("FIREOFF_MAX_LON", "76.4931")),
        }
        # Backwards-compatible alias; both names point at the active sector.
        self.nilgiris_bbox = self.sector_bbox
        self.grid_size = 40
        self.cell_metres = 100.0
        self.human_approval_required = os.getenv("FIREOFF_REQUIRE_APPROVAL", "1") != "0"

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.incident_store.parent.mkdir(parents=True, exist_ok=True)
        self.decision_store.parent.mkdir(parents=True, exist_ok=True)
        self.ingestion_status.parent.mkdir(parents=True, exist_ok=True)


settings = Settings()
