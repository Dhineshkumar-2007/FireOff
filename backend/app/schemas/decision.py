"""Schemas for the deterministic three-agent workflow.

The workflow is stateful and auditable: decisions persist to a JSON store and
every human decision (approval, rejection, modification, execution report,
closure) is recorded with reviewer, note and timestamp. LLMs are optional and
never bypass these safety gates.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

ApprovalStatus = Literal[
    "PENDING",
    "APPROVED",
    "REJECTED",
    "MODIFIED",
    "EXECUTION_REPORTED",
    "CLOSED",
]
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
    routing: dict[str, Any] | None = None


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
    optimization_status: str = "OPTIMAL"
    verification_status: Literal["VERIFIED", "REQUIRES_VERIFICATION"] = "VERIFIED"
    verification_required_tasks: list[str] = Field(default_factory=list)
    unassigned_reasons: dict[str, str] = Field(default_factory=dict)
    nearest_team_baseline: dict[str, Any] = Field(default_factory=dict)
    route_safety_policy: str = (
        "Only SAFE, time-aware, capacity-feasible routes may be allocated."
    )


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


class ApprovalEvent(BaseModel):
    from_status: str | None = None
    to_status: ApprovalStatus
    reviewer: str
    note: str | None = None
    timestamp: datetime
    details: dict[str, Any] | None = None


class ModificationRecord(BaseModel):
    reviewer: str
    note: str
    timestamp: datetime
    changes: dict[str, Any] = Field(default_factory=dict)


class ExecutionReport(BaseModel):
    reviewer: str
    note: str | None = None
    reported_at: datetime
    executed_actions: list[dict[str, Any]] = Field(default_factory=list)
    outcome: str = "REPORTED"
    dispatched_by_system: Literal[False] = False


class DecisionResponse(BaseModel):
    decision_id: str
    generated_at: datetime
    risk_assessment: RiskAssessment
    resource_plan: ResourcePlan
    recommendations: list[ActionRecommendation]
    trace: list[AgentTrace]
    approval_status: ApprovalStatus = "PENDING"
    approval_history: list[ApprovalEvent] = Field(default_factory=list)
    modifications: list[ModificationRecord] = Field(default_factory=list)
    execution_report: ExecutionReport | None = None
    closed_at: datetime | None = None
    requires_human_approval: Literal[True] = True
    workflow_version: str = "three-agent-deterministic-v2"
    evidence_provenance: dict[str, str] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class DecisionListResponse(BaseModel):
    decisions: list[DecisionResponse]
    count: int


class ApprovalRequest(BaseModel):
    decision_id: str
    approved: bool
    reviewer: str = Field(min_length=1)
    note: str | None = None


class ModifyRequest(BaseModel):
    decision_id: str
    reviewer: str = Field(min_length=1)
    note: str = Field(min_length=1)
    action_override: ActionType | None = None
    target_override: dict[str, Any] | None = None
    assigned_resources_override: list[str] | None = None


class ExecutionReportRequest(BaseModel):
    decision_id: str
    reviewer: str = Field(min_length=1)
    note: str | None = None
    executed_actions: list[dict[str, Any]] = Field(default_factory=list)
    outcome: str = "REPORTED"


class CloseRequest(BaseModel):
    decision_id: str
    reviewer: str = Field(min_length=1)
    note: str | None = None
