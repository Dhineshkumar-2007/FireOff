"""Schemas for terrain-aware route safety evaluation."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class RouteSafetyRequest(BaseModel):
    start_latitude: float = Field(ge=11.601, le=11.637)
    start_longitude: float = Field(ge=76.4564, le=76.4931)
    target_latitude: float = Field(ge=11.601, le=11.637)
    target_longitude: float = Field(ge=76.4564, le=76.4931)
    speed_kmh: float = Field(default=12.0, ge=1, le=120)
    safety_margin_minutes: float = Field(default=10.0, ge=0, le=120)
    max_slope_deg: float = Field(default=32.0, ge=0, le=80)

    hazard_arrival_min: float | None = Field(default=None, ge=0, le=10_000)
    fire_arrival_grid: list[list[float | None]] | None = None
    elevation_m: list[list[float]] | None = None
    slope_deg: list[list[float]] | None = None
    fuel: list[list[str]] | None = None
    blocked_cells: list[list[int]] = Field(default_factory=list, max_length=1600)
    restricted_cells: list[list[int]] = Field(default_factory=list, max_length=1600)


class RouteWaypoint(BaseModel):
    x: int
    y: int
    latitude: float
    longitude: float
    elevation_m: float
    slope_deg: float
    fuel: str
    restricted: bool = False
    cumulative_distance_m: float
    cumulative_eta_min: float
    fire_arrival_min: float | None = None
    cell_safety_margin_min: float | None = None


class BlockedSegment(BaseModel):
    x: int
    y: int
    reason: Literal["blocked", "water", "fire_hazard", "start_or_target_obstacle"]
    detail: str


class RouteSafetyResponse(BaseModel):
    source: Literal["SIMULATION"] = "SIMULATION"
    data_provenance: Literal["SIMULATION"] = "SIMULATION"
    terrain_provenance: Literal["OPERATOR_INPUT", "SYNTHETIC_DEMO"]
    status: Literal["SAFE", "WARNING", "UNSAFE", "REQUIRES_VERIFICATION", "NO_FEASIBLE_ROUTE"]
    algorithm: Literal["terrain_aware_astar"] = "terrain_aware_astar"
    path: list[RouteWaypoint] = Field(default_factory=list)
    distance_m: float | None = None
    eta_minutes: float | None = None
    hazard_arrival_min: float | None = None
    safety_margin_minutes: float
    min_safety_margin_min: float | None = None
    hazard_exposure: float | None = None
    blocked_segments: list[BlockedSegment] = Field(default_factory=list)
    restricted_segments: list[dict[str, Any]] = Field(default_factory=list)
    explanation: str
    warnings: list[str] = Field(default_factory=list)
