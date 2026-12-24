"""Schemas for deterministic resource allocation."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

RouteStatus = Literal["SAFE", "WARNING", "UNKNOWN", "UNSAFE"]
VerificationStatus = Literal["VERIFIED", "REQUIRES_VERIFICATION"]
OptimizationStatus = Literal[
    "OPTIMAL",
    "FEASIBLE_WITH_UNASSIGNED",
    "NO_FEASIBLE_SOLUTION",
    "REQUIRES_VERIFICATION",
]


class Team(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    name: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    cell_x: int | None = None
    cell_y: int | None = None
    capacity: int = Field(default=4, ge=1, le=100)
    speed_kmh: float = Field(default=12, ge=1, le=120)
    available: bool = True
    max_slope_deg: float = Field(default=22, ge=0, le=90)


class Task(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    incident_id: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    cell_x: int | None = None
    cell_y: int | None = None
    priority: float = Field(default=1, ge=0, le=10)
    required_capacity: int = Field(default=1, ge=1, le=100)
    route_status: RouteStatus = "UNKNOWN"


class OptimizationRequest(BaseModel):
    teams: list[Team] = Field(default_factory=list)
    tasks: list[Task] = Field(min_length=1)
    unsafe_pairs: list[tuple[str, str]] = Field(default_factory=list)
    safety_margin_minutes: float = Field(default=10, ge=0, le=120)
    routing: dict[str, Any] | None = None


class Allocation(BaseModel):
    team_id: str
    task_id: str
    distance_m: float
    travel_minutes: float
    cost: float
    explanation: str
    route_status: RouteStatus
    human_approval_required: bool = True
    route: dict[str, Any] | None = None
    verification_status: VerificationStatus = "VERIFIED"


class OptimizationResponse(BaseModel):
    allocations: list[Allocation]
    unassigned_tasks: list[str]
    total_cost: float
    utilization: float = Field(ge=0, le=1)
    coverage_summary: dict[str, float]
    optimization_status: OptimizationStatus
    verification_status: VerificationStatus = "VERIFIED"
    verification_required_tasks: list[str] = Field(default_factory=list)
    unassigned_reasons: dict[str, str] = Field(default_factory=dict)
    nearest_team_baseline: dict[str, Any] = Field(default_factory=dict)
    safety_policy: str = (
        "Only SAFE, time-aware, capacity-feasible routes may be assigned; unsafe or "
        "unknown routes require human verification and are never auto-allocated."
    )
    explanation: str
    human_approval_required: bool = True


class VerificationQueueItem(BaseModel):
    task_id: str
    reasons: list[str]
    candidates: list[str] = Field(default_factory=list)
