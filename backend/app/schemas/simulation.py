"""Schemas for simplified fire-spread simulation."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class SimulationScenario(BaseModel):
    name: str | None = None
    ignition_x: int | None = Field(default=None, ge=0, le=39)
    ignition_y: int | None = Field(default=None, ge=0, le=39)
    latitude: float = Field(default=11.6114, ge=11.0, le=13.0)
    longitude: float = Field(default=76.4752, ge=75.0, le=78.0)
    wind_speed_kmh: float = Field(default=15, ge=0, le=200)
    wind_direction_deg: float = Field(default=0, ge=0, le=360)
    duration_min: int = Field(default=30, ge=1, le=720)


class WeatherStep(BaseModel):
    at_min: float = Field(ge=0)
    wind_speed_kmh: float = Field(ge=0, le=200)
    wind_direction_deg: float = Field(ge=0, le=360)


class SimulationRequest(BaseModel):
    scenarios: list[SimulationScenario] = Field(default_factory=list, max_length=12)
    weather_series: list[WeatherStep] = Field(default_factory=list, max_length=96)
    time_step_min: float = Field(default=5, gt=0, le=60)


class SimulationResponse(BaseModel):
    source: Literal["SIMULATION"] = "SIMULATION"
    data_status: Literal["SIMULATED"] = "SIMULATED"
    scenario_count: int
    scenarios: list[dict[str, Any]]
    note: str
