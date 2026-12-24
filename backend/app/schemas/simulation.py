"""Schemas for simplified fire-spread simulation.

All simulations are explicitly labelled ``SIMULATED``. Optional terrain and
weather constraints are operator/model inputs, not validated physical
parameterisations.
"""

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
    relative_humidity: float | None = Field(default=None, ge=0, le=100)
    temperature_c: float | None = Field(default=None, ge=-40, le=60)
    fuel_moisture_pct: float | None = Field(default=None, ge=0, le=200)


class SimulationRequest(BaseModel):
    scenarios: list[SimulationScenario] = Field(default_factory=list, max_length=12)
    weather_series: list[WeatherStep] = Field(default_factory=list, max_length=96)
    time_step_min: float = Field(default=5, gt=0, le=60)

    # Optional environment/terrain overlays (all 40x40 arrays are row-major [y][x]).
    relative_humidity: float | None = Field(default=None, ge=0, le=100)
    temperature_c: float | None = Field(default=None, ge=-40, le=60)
    fuel_moisture_pct: float | None = Field(default=None, ge=0, le=200)
    elevation_m: list[list[float]] | None = None
    slope_deg: list[list[float]] | None = None
    fuel: list[list[str]] | None = None
    # Cells fire cannot spread into (roads, firebreaks, water bodies).
    blocked_cells: list[list[int]] = Field(default_factory=list, max_length=1600)
    # Cells where crew operations are restricted; fire may still spread there.
    restricted_cells: list[list[int]] = Field(default_factory=list, max_length=1600)


class SimulationResponse(BaseModel):
    source: Literal["SIMULATION"] = "SIMULATION"
    data_status: Literal["SIMULATED"] = "SIMULATED"
    data_provenance: Literal["SIMULATION"] = "SIMULATION"
    scenario_count: int
    scenarios: list[dict[str, Any]]
    comparison: list[dict[str, Any]] = Field(default_factory=list)
    overlay_summary: dict[str, Any] = Field(default_factory=dict)
    note: str
