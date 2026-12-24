from __future__ import annotations

from backend.app.optimization.allocator import optimize_resources
from backend.app.schemas.resource import OptimizationRequest, Task, Team


def test_multi_incident_allocation_and_priority():
    teams = [
        Team(id="alpha", latitude=11.6114, longitude=76.4752, capacity=4, speed_kmh=15),
        Team(id="bravo", latitude=11.6200, longitude=76.4840, capacity=2, speed_kmh=12),
    ]
    tasks = [
        Task(
            id="high",
            latitude=11.6120,
            longitude=76.4758,
            priority=9,
            required_capacity=2,
            route_status="SAFE",
            hazard_arrival_min=90,
        ),
        Task(
            id="low",
            latitude=11.6180,
            longitude=76.4820,
            priority=3,
            required_capacity=2,
            route_status="WARNING",
            hazard_arrival_min=120,
        ),
    ]
    response = optimize_resources(OptimizationRequest(teams=teams, tasks=tasks))
    assert response.optimization_status == "OPTIMAL"
    assert {item.task_id for item in response.allocations} == {"high", "low"}


def test_unsafe_unknown_and_insufficient_capacity_never_assigned():
    teams = [Team(id="alpha", latitude=11.6114, longitude=76.4752, capacity=1)]
    tasks = [
        Task(
            id="unsafe",
            latitude=11.6120,
            longitude=76.4758,
            route_status="UNSAFE",
            required_capacity=1,
        ),
        Task(
            id="unknown",
            latitude=11.6120,
            longitude=76.4758,
            route_status="UNKNOWN",
            required_capacity=1,
        ),
        Task(
            id="too_big",
            latitude=11.6120,
            longitude=76.4758,
            route_status="SAFE",
            required_capacity=4,
        ),
    ]
    response = optimize_resources(OptimizationRequest(teams=teams, tasks=tasks))
    assert response.optimization_status == "NO_FEASIBLE_SOLUTION"
    assert response.allocations == []
    assert len(response.unassigned_tasks) == 3


def test_safe_route_requires_hazard_arrival_before_assignment():
    teams = [Team(id="alpha", latitude=11.6114, longitude=76.4752, capacity=4, speed_kmh=15)]
    tasks = [
        Task(
            id="unverified-safe",
            latitude=11.6120,
            longitude=76.4758,
            priority=9,
            required_capacity=1,
            route_status="SAFE",
            # No hazard_arrival_min: route safety cannot be verified.
        )
    ]
    response = optimize_resources(OptimizationRequest(teams=teams, tasks=tasks))
    assert response.optimization_status == "NO_FEASIBLE_SOLUTION"
    assert response.allocations == []
    assert response.unassigned_tasks == ["unverified-safe"]


def test_no_available_teams_is_no_feasible_solution():
    response = optimize_resources(
        OptimizationRequest(
            teams=[Team(id="offline", available=False)],
            tasks=[Task(id="task", route_status="SAFE")],
        )
    )
    assert response.optimization_status == "NO_FEASIBLE_SOLUTION"
