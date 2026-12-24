from __future__ import annotations

from backend.app.config import settings
from backend.app.optimization.allocator import optimize_resources
from backend.app.schemas.resource import OptimizationRequest, Task, Team
from backend.app.simulation.fire_simulator import GRID_SIZE


def _center(x: int, y: int) -> tuple[float, float]:
    bbox = settings.sector_bbox
    lat = bbox["max_lat"] - (y + 0.5) * (bbox["max_lat"] - bbox["min_lat"]) / GRID_SIZE
    lon = bbox["min_lon"] + (x + 0.5) * (bbox["max_lon"] - bbox["min_lon"]) / GRID_SIZE
    return round(lat, 6), round(lon, 6)


def _fire_grid(value: float) -> list[list[float]]:
    return [[value] * GRID_SIZE for _ in range(GRID_SIZE)]


def test_allocation_baseline_and_verification_are_explicit():
    teams = [
        Team(id="alpha", latitude=11.6114, longitude=76.4752, capacity=4, speed_kmh=15),
        Team(id="bravo", latitude=11.6200, longitude=76.4840, capacity=2, speed_kmh=12),
    ]
    tasks = [
        Task(
            id="safe-task",
            latitude=11.6120,
            longitude=76.4758,
            priority=9,
            required_capacity=2,
            route_status="SAFE",
            hazard_arrival_min=90,
        ),
        Task(
            id="unverified-task",
            latitude=11.6150,
            longitude=76.4800,
            priority=8,
            required_capacity=1,
            route_status="UNKNOWN",
        ),
    ]
    response = optimize_resources(OptimizationRequest(teams=teams, tasks=tasks))
    assert response.optimization_status == "FEASIBLE_WITH_UNASSIGNED"
    assert response.verification_status == "REQUIRES_VERIFICATION"
    assert response.verification_required_tasks == ["unverified-task"]
    assert response.unassigned_reasons["unverified-task"] == "route_safety_unknown"
    assert {item.task_id for item in response.allocations} == {"safe-task"}
    assert response.allocations[0].verification_status == "VERIFIED"
    baseline = response.nearest_team_baseline
    assert baseline["naive_coverage"] == 2
    assert baseline["naive_safety_violating_assignments"] >= 1
    assert baseline["unsafe_assignments_avoided"] >= 1
    assert "nearest_safe_greedy_assignments" in baseline
    assert "coverage_delta_vs_nearest_safe" in baseline
    assert all(item.route_status != "UNSAFE" for item in response.allocations)


def test_allocation_with_routing_integrates_astar_paths():
    start_lat, start_lon = _center(20, 28)
    target_lat, target_lon = _center(24, 30)
    team = Team(id="alpha", latitude=start_lat, longitude=start_lon, capacity=2, speed_kmh=12)
    task = Task(
        id="route-task",
        latitude=target_lat,
        longitude=target_lon,
        priority=8,
        required_capacity=1,
        route_status="SAFE",
        hazard_arrival_min=120,
    )
    elevation = [[0.0] * GRID_SIZE for _ in range(GRID_SIZE)]
    slope = [[0.0] * GRID_SIZE for _ in range(GRID_SIZE)]
    fuel = [["grassland"] * GRID_SIZE for _ in range(GRID_SIZE)]
    request = OptimizationRequest(
        teams=[team],
        tasks=[task],
        routing={
            "fire_arrival_grid": _fire_grid(999.0),
            "elevation_m": elevation,
            "slope_deg": slope,
            "fuel": fuel,
        },
    )
    response = optimize_resources(request)
    assert response.optimization_status == "OPTIMAL"
    assert response.verification_status == "VERIFIED"
    allocation = response.allocations[0]
    assert allocation.route is not None
    assert allocation.route["status"] == "SAFE"
    assert allocation.route["path"]
    assert allocation.route["distance_m"] > 0
    assert allocation.travel_minutes > 0
    assert allocation.explanation.startswith("route=SAFE")
    assert any(item["naive_safety_violating_assignments"] == 0 for item in [response.nearest_team_baseline])

    unsafe_request = OptimizationRequest(
        teams=[team],
        tasks=[task],
        routing={"fire_arrival_grid": _fire_grid(0.0)},
    )
    unsafe = optimize_resources(unsafe_request)
    assert unsafe.allocations == []
    assert unsafe.optimization_status == "NO_FEASIBLE_SOLUTION"
    assert unsafe.unassigned_reasons["route-task"] in {
        "route_unsafe_fire_margin",
        "route_no_feasible_path",
    }
    assert unsafe.nearest_team_baseline["unsafe_assignments_avoided"] >= 1


def test_routing_never_assigns_restricted_or_blocked_route_as_safe():
    start_lat, start_lon = _center(5, 5)
    target_lat, target_lon = _center(6, 5)
    elevation = [[0.0] * GRID_SIZE for _ in range(GRID_SIZE)]
    slope = [[0.0] * GRID_SIZE for _ in range(GRID_SIZE)]
    fuel = [["grassland"] * GRID_SIZE for _ in range(GRID_SIZE)]
    team = Team(id="alpha", latitude=start_lat, longitude=start_lon, capacity=2)
    task = Task(id="near", latitude=target_lat, longitude=target_lon, priority=5, route_status="SAFE")
    restricted = optimize_resources(
        OptimizationRequest(
            teams=[team],
            tasks=[task],
            routing={
                "fire_arrival_grid": _fire_grid(999.0),
                "elevation_m": elevation,
                "slope_deg": slope,
                "fuel": fuel,
                "restricted_cells": [[6, 5]],
            },
        )
    )
    assert restricted.allocations == []
    assert restricted.unassigned_reasons["near"] == "route_warning_requires_review"
    assert restricted.verification_required_tasks == ["near"]

    blocked_target = optimize_resources(
        OptimizationRequest(
            teams=[team],
            tasks=[task],
            routing={
                "fire_arrival_grid": _fire_grid(999.0),
                "elevation_m": elevation,
                "slope_deg": slope,
                "fuel": fuel,
                "blocked_cells": [[6, 5]],
            },
        )
    )
    assert blocked_target.allocations == []
    assert blocked_target.unassigned_reasons["near"] == "route_no_feasible_path"
