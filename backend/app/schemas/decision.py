"""Schemas for the deterministic three-agent workflow."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

ApprovalStatus = Literal["PENDING", "APPROVED", "REJECTED"]
ActionType = Literal[
    "VERIFY_INCIDENT",
    "DEPLOY_TEAM",
    "REPOSITION_RESOURCE",
    "EVACUATE_AREA",
    "MONITOR_ONLY",
    "NO_SAFE_ROUTE",
]


class DecisionRequest(BaseModel):
    unsafe_pairs: list[list[str]] = Field(default_factory=list)
    safety_margin_minutes: float = Field(default=10, ge=0, le=120)
    occurrence_predictions: list[dict[str, Any]] = Field(default_factory=list)
    incidents: list[dict[str, Any]] = Field(default_factory=list)
    simulation: dict[str, Any] = Field(default_factory=dict)
    teams: list[dict[str, Any]] = Field(default_factory=list)
    weather: dict[str, Any] = Field(default_factory=dict)
    terrain: dict[str, Any] = Field(default_factory=dict)
    rangers: list[dict[str, Any]] = Field(default_factory=list)


class AgentTrace(BaseModel):
    agent: str
    status: Literal["OK", "DEGRADED", "ERROR"]
    inputs: list[str]
    outputs: list[str]
    evidence: list[str] = Field(default_factory=list)
    explanation: str
    warnings: list[str] = Field(default_factory=list)


class RiskAssessment(BaseModel):
    risk_score: float = Field(ge=0, le=1)
    risk_class: Literal["LOW", "MODERATE", "HIGH", "CRITICAL"]
    priority: int = Field(ge=0, le=10)
    high_risk_zones: list[dict[str, Any]] = Field(default_factory=list)
    threatened_assets: list[str] = Field(default_factory=list)
    evidence: list[str] = Field(default_factory=list)


class ResourcePlan(BaseModel):
    assignments: list[dict[str, Any]] = Field(default_factory=list)
    unassigned_tasks: list[str] = Field(default_factory=list)
    utilization: float = Field(ge=0, le=1)
    resource_shortages: list[str] = Field(default_factory=list)
    explanation: str


class ActionRecommendation(BaseModel):
    action: ActionType
    target: dict[str, Any] = Field(default_factory=dict)
    assigned_resources: list[str] = Field(default_factory=list)
    priority: int = Field(ge=0, le=10)
    evidence: list[str] = Field(default_factory=list)
    expected_benefit: str
    uncertainty: float = Field(ge=0, le=1)
    approval_status: ApprovalStatus = "PENDING"
    human_approval_required: Literal[True] = True


class DecisionResponse(BaseModel):
    decision_id: str
    generated_at: datetime
    risk_assessment: RiskAssessment
    resource_plan: ResourcePlan
    recommendations: list[ActionRecommendation]
    trace: list[AgentTrace]
    approval_status: ApprovalStatus = "PENDING"
    warnings: list[str] = Field(default_factory=list)


class ApprovalRequest(BaseModel):
    decision_id: str
    approved: bool
    reviewer: str = Field(min_length=1)
    note: str | None = None
