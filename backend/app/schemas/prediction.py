"""Schemas for wildfire occurrence prediction."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

RiskCategory = Literal["LOW", "MODERATE", "HIGH", "CRITICAL"]


class FeatureRecord(BaseModel):
    """One geographic cell/feature record for occurrence inference."""

    cell_id: str | None = None
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    observation_time: datetime | None = None

    temperature_c: float | None = Field(default=None, ge=-50, le=70)
    relative_humidity: float | None = Field(default=None, ge=0, le=100)
    wind_speed_kmh: float | None = Field(default=None, ge=0, le=200)
    wind_direction_deg: float | None = Field(default=None, ge=0, le=360)
    rainfall_mm: float | None = Field(default=None, ge=0)
    consecutive_dry_days: float | None = Field(default=None, ge=0)

    elevation_m: float | None = None
    slope_deg: float | None = Field(default=None, ge=0, le=90)
    aspect_deg: float | None = Field(default=None, ge=0, le=360)

    land_cover: str | None = None
    vegetation_index: float | None = None
    vegetation_dryness: float | None = Field(default=None, ge=0, le=1)

    previous_fire: float | None = Field(default=None, ge=0)
    historical_fire_density: float | None = Field(default=None, ge=0)
    seasonal_fire_frequency: float | None = Field(default=None, ge=0)
    distance_to_historical_incident_m: float | None = Field(default=None, ge=0)

    prediction_horizon_days: int = Field(default=7, ge=1, le=30)
    simulated_input: bool = False
    data_quality: list[str] = Field(default_factory=list)

    @field_validator("land_cover")
    @classmethod
    def normalise_land_cover(cls, value: str | None) -> str | None:
        return value.strip().lower() if value else value


class OccurrencePrediction(BaseModel):
    probability: float = Field(ge=0, le=1)
    risk_category: RiskCategory
    model_version: str
    model_status: Literal["TRAINED_MODEL", "DEMO_MODEL", "UNTRAINED_MODEL"]
    prediction_timestamp: datetime
    prediction_horizon_days: int
    data_quality: list[str] = Field(default_factory=list)
    uncertainty: float | None = Field(default=None, ge=0, le=0.5)
    uncertainty_method: str | None = None
    prediction_interval: list[float] | None = None
    evidence: list[str] = Field(default_factory=list)
    cell_id: str | None = None
    data_provenance: str = "MODEL_PREDICTION"
    training_data_provenance: str | None = None
    validated_on_nilgiris: bool = False
    risk_thresholds: dict[str, float] = Field(default_factory=dict)
    ensemble_members: int | None = None
    simulated_input: bool = False


class OccurrencePredictionResponse(OccurrencePrediction):
    source: Literal["MODEL_PREDICTION"] = "MODEL_PREDICTION"
    validated_on_nilgiris: bool = False


class BatchPredictionRequest(BaseModel):
    records: list[FeatureRecord] = Field(min_length=1, max_length=2000)
    prediction_horizon_days: int | None = Field(default=None, ge=1, le=30)

    @model_validator(mode="after")
    def apply_default_horizon(self) -> "BatchPredictionRequest":
        if self.prediction_horizon_days is not None:
            for record in self.records:
                record.prediction_horizon_days = self.prediction_horizon_days
        return self


class BatchPredictionResponse(BaseModel):
    predictions: list[OccurrencePrediction]
    model_status: str
    model_version: str
    validated_on_nilgiris: bool = False
    generated_at: datetime


class ForecastPredictRequest(BaseModel):
    """v1 forecast request: either one ``record`` or a ``records`` batch."""

    record: FeatureRecord | None = None
    records: list[FeatureRecord] = Field(default_factory=list, max_length=2000)
    prediction_horizon_days: int | None = Field(default=None, ge=1, le=30)

    @model_validator(mode="after")
    def validate_records(self) -> "ForecastPredictRequest":
        if self.record is not None and not self.records:
            self.records = [self.record]
        if not self.records:
            raise ValueError("Provide either 'record' or a non-empty 'records' list")
        if self.prediction_horizon_days is not None:
            for item in self.records:
                item.prediction_horizon_days = self.prediction_horizon_days
        return self


class ForecastPredictResponse(BaseModel):
    predictions: list[OccurrencePrediction]
    model_status: Literal["TRAINED_MODEL", "DEMO_MODEL", "UNTRAINED_MODEL"]
    model_version: str
    validated_on_nilgiris: bool = False
    training_data_provenance: str = "UNKNOWN"
    generated_at: datetime
    source: Literal["MODEL_PREDICTION"] = "MODEL_PREDICTION"
    warnings: list[str] = Field(default_factory=list)


class ModelStatusResponse(BaseModel):
    model_status: Literal["TRAINED_MODEL", "DEMO_MODEL", "UNTRAINED_MODEL"]
    model_version: str
    model_name: str | None = None
    trained_at: datetime | None = None
    data_status: str
    data_provenance: str = "UNKNOWN"
    validated_on_nilgiris: bool = False
    metrics: dict[str, Any] = Field(default_factory=dict)
    calibration: dict[str, Any] = Field(default_factory=dict)
    uncertainty_method: str = "unavailable"
    training_rows: int = 0
    validation_rows: int = 0
    risk_thresholds: dict[str, float] = Field(default_factory=dict)
    limitations: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class ForecastMetadataResponse(BaseModel):
    model_status: str
    provenance: dict[str, Any]
    model_version: str
    model_card: dict[str, Any] | None = None
    feature_names: list[str]
    risk_thresholds: dict[str, float]
    warnings: list[str] = Field(default_factory=list)


class ForecastHealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    model_status: str
    model_version: str
    data_provenance: str
    validated_on_nilgiris: bool
    checked_at: datetime
    warnings: list[str] = Field(default_factory=list)


class ForecastEvaluationResponse(BaseModel):
    status: str
    path: str
    report: dict[str, Any] | None = None
    evaluation_provenance: str | None = None
    warnings: list[str] = Field(default_factory=list)
