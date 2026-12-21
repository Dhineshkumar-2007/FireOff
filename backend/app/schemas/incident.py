"""Schemas for observed active-fire incidents."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

IncidentSource = Literal["FSI", "VIIRS", "MODIS", "MANUAL"]
IncidentStatus = Literal["new", "tracked", "contained", "closed"]


class IncidentBase(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    observed_at: datetime
    source: IncidentSource
    detection_confidence: float | None = Field(default=None, ge=0, le=1)
    detection_type: str = "thermal_anomaly"
    status: IncidentStatus = "new"
    raw_payload: dict[str, Any] | None = None

    @field_validator("detection_type")
    @classmethod
    def clean_detection_type(cls, value: str) -> str:
        return value.strip() or "thermal_anomaly"


class IncidentCreate(IncidentBase):
    pass


class Incident(IncidentBase):
    incident_id: str
    cluster_id: str | None = None
    received_at: datetime
    last_updated_at: datetime
    quality_flags: list[str] = Field(default_factory=list)
    is_observation: Literal[True] = True


class IncidentQuery(BaseModel):
    source: IncidentSource | None = None
    status: IncidentStatus | None = None
    from_time: datetime | None = None
    to_time: datetime | None = None
    limit: int = Field(default=200, ge=1, le=1000)


class IncidentListResponse(BaseModel):
    incidents: list[Incident]
    count: int
    stale: bool = False
    last_sync_at: datetime | None = None
    note: str = "Observed detections only; not model predictions."


class IngestRequest(BaseModel):
    source: Literal["FSI", "VIIRS", "MODIS"]
    text: str = Field(min_length=1)
    filename: str | None = None
