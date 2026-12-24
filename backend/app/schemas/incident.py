"""Schemas for observed active-fire incidents and ingestion status."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

IncidentSource = Literal["FSI", "VIIRS", "MODIS", "MANUAL"]
LegacyIncidentStatus = Literal["new", "tracked", "contained", "closed"]
LifecycleStatus = Literal[
    "DETECTED",
    "UNDER_REVIEW",
    "VERIFIED",
    "ACTIVE",
    "CONTAINED",
    "CLOSED",
    "UNCONFIRMED",
]
IncidentStatus = LegacyIncidentStatus
IncidentProvenance = Literal["OBSERVED", "OPERATOR_INPUT"]


class IncidentBase(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    observed_at: datetime
    source: IncidentSource
    detection_confidence: float | None = Field(default=None, ge=0, le=1)
    source_confidence_raw: str | None = None
    detection_type: str = "thermal_anomaly"
    status: IncidentStatus = "new"
    lifecycle_status: LifecycleStatus = "DETECTED"
    provenance: IncidentProvenance = "OBSERVED"
    satellite: str | None = None
    instrument: str | None = None
    brightness_k: float | None = None
    frp_mw: float | None = None
    daynight: str | None = None
    raw_payload: dict[str, Any] | None = None

    @field_validator("detection_type")
    @classmethod
    def clean_detection_type(cls, value: str) -> str:
        return value.strip() or "thermal_anomaly"

    @field_validator("lifecycle_status", mode="before")
    @classmethod
    def normalise_lifecycle(cls, value: Any) -> Any:
        if value is None:
            return "DETECTED"
        return str(value).upper()


class IncidentCreate(IncidentBase):
    pass


class Incident(IncidentBase):
    incident_id: str
    cluster_id: str | None = None
    cluster_size: int = 1
    received_at: datetime
    last_updated_at: datetime
    quality_flags: list[str] = Field(default_factory=list)
    status_history: list[dict[str, Any]] = Field(default_factory=list)
    is_observation: Literal[True] = True


class IncidentQuery(BaseModel):
    source: IncidentSource | None = None
    status: str | None = None
    lifecycle_status: LifecycleStatus | None = None
    from_time: datetime | None = None
    to_time: datetime | None = None
    limit: int = Field(default=200, ge=1, le=1000)


class IncidentListResponse(BaseModel):
    incidents: list[Incident]
    count: int
    stale: bool = False
    last_sync_at: datetime | None = None
    lifecycle_counts: dict[str, int] = Field(default_factory=dict)
    note: str = "Observed detections only; not model predictions."


class IngestRequest(BaseModel):
    source: Literal["FSI", "VIIRS", "MODIS"]
    text: str = Field(min_length=1)
    filename: str | None = None


class LifecycleUpdateRequest(BaseModel):
    lifecycle_status: LifecycleStatus
    reviewer: str = Field(min_length=1, max_length=120)
    note: str | None = Field(default=None, max_length=500)


class SourceStatus(BaseModel):
    source: str
    configured: bool
    state: Literal["OK", "STALE", "ERROR", "NOT_CONFIGURED", "DISABLED"]
    last_attempt_at: datetime | None = None
    last_success_at: datetime | None = None
    last_error: str | None = None
    records_last_run: int = 0
    consecutive_failures: int = 0
    stale_after_minutes: float = 60.0
    freshness_minutes: float | None = None
    provenance: Literal["OBSERVED", "EXTERNAL_API", "UNKNOWN"] = "EXTERNAL_API"
    note: str | None = None


class IngestionStatusResponse(BaseModel):
    live_ingestion_enabled: bool
    interval_minutes: float
    sources: list[SourceStatus]
    checked_at: datetime
    note: str = (
        "NOT_CONFIGURED means no credential/endpoint was supplied; no synthetic "
        "detections are inserted in its place."
    )


class RefreshResponse(BaseModel):
    checked_at: datetime
    results: dict[str, dict[str, Any]]
    ingested_total: int
    configuration_required: list[str] = Field(default_factory=list)
    errors: dict[str, str] = Field(default_factory=dict)
