from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.config import settings
from backend.app.optimization.route_safety import evaluate_route_safety
from backend.app.schemas.route import RouteSafetyRequest
from backend.app.simulation.fire_simulator import GRID_SIZE, grid_from_latlon
from backend.app.main import app

client = TestClient(app)


def _center(x: int, y: int) -> tuple[float, float]:
    bbox = settings.sector_bbox
    lat = bbox["max_lat"] - (y + 0.5) * (bbox["max_lat"] - bbox["min_lat"]) / GRID_SIZE
    lon = bbox["min_lon"] + (x + 0.5) * (bbox["max_lon"] - bbox["min_lon"]) / GRID_SIZE
    return round(lat, 6), round(lon, 6)


def _flat_terrain(fuel: str = "grassland") -> tuple[list[list[float]], list[list[float]], list[list[str]]]:
    return (
        [[0.0] * GRID_SIZE for _ in range(GRID_SIZE)],
        [[0.0] * GRID_SIZE for _ in range(GRID_SIZE)],
        [[fuel] * GRID_SIZE for _ in range(GRID_SIZE)],
    )


def _fire_grid(value: float | None) -> list[list[float | None]]:
    return [[value] * GRID_SIZE for _ in range(GRID_SIZE)]


def test_route_without_hazard_timing_requires_verification():
    start_lat, start_lon = _center(20, 28)
    assert grid_from_latlon(start_lat, start_lon) == (20, 28)
    target_lat, target_lon = _center(24, 30)
    result = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
        )
    )
    assert result.status == "REQUIRES_VERIFICATION"
    assert result.path
    assert result.distance_m and result.distance_m > 0
    assert result.eta_minutes and result.eta_minutes > 0
    assert result.hazard_exposure is None
    assert result.min_safety_margin_min is None
    assert result.terrain_provenance == "SYNTHETIC_DEMO"
    assert any("cannot be certified SAFE" in warning for warning in result.warnings)
    assert "terrain_aware_astar" in result.explanation


def test_route_safe_when_clearance_verified_and_unsafe_when_overtaken():
    elevation, slope, fuel = _flat_terrain()
    start_lat, start_lon = _center(20, 28)
    target_lat, target_lon = _center(24, 30)
    safe = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
            elevation_m=elevation,
            slope_deg=slope,
            fuel=fuel,
            fire_arrival_grid=_fire_grid(999.0),
            safety_margin_minutes=10,
        )
    )
    assert safe.status == "SAFE"
    assert safe.hazard_exposure == 0.0
    assert safe.min_safety_margin_min is not None and safe.min_safety_margin_min > 10
    assert safe.terrain_provenance == "OPERATOR_INPUT"
    assert safe.source == "SIMULATION"
    assert safe.blocked_segments == []

    unsafe = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
            elevation_m=elevation,
            slope_deg=slope,
            fuel=fuel,
            fire_arrival_grid=_fire_grid(0.0),
        )
    )
    assert unsafe.status == "UNSAFE"
    assert unsafe.hazard_exposure and unsafe.hazard_exposure > 0
    assert unsafe.min_safety_margin_min is not None and unsafe.min_safety_margin_min < 0
    assert any(segment.reason == "fire_hazard" for segment in unsafe.blocked_segments)

    target_only_late = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
            hazard_arrival_min=1.0,
        )
    )
    assert target_only_late.status == "UNSAFE"

    target_only_safe = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
            hazard_arrival_min=120.0,
        )
    )
    assert target_only_safe.status == "SAFE"


def test_route_avoids_blocked_and_water_and_flags_restricted_cells():
    elevation, slope, fuel = _flat_terrain()
    start_lat, start_lon = _center(5, 5)
    target_lat, target_lon = _center(10, 5)
    blocked = [[7, 4], [7, 5], [7, 6]]
    blocked_result = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
            elevation_m=elevation,
            slope_deg=slope,
            fuel=fuel,
            blocked_cells=blocked,
            fire_arrival_grid=_fire_grid(999.0),
        )
    )
    assert blocked_result.status == "SAFE"
    path_cells = {(item.x, item.y) for item in blocked_result.path}
    assert not path_cells & {tuple(cell) for cell in blocked}
    assert blocked_result.distance_m and blocked_result.distance_m > 500.0
    assert any(segment.reason == "blocked" and segment.x == 7 for segment in blocked_result.blocked_segments)

    # A start cell covered by water is infeasible rather than silently ignored.
    water_elevation, water_slope, water_fuel = _flat_terrain()
    water_fuel[5][5] = "water"
    water_result = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
            elevation_m=water_elevation,
            slope_deg=water_slope,
            fuel=water_fuel,
            fire_arrival_grid=_fire_grid(999.0),
        )
    )
    assert water_result.status == "NO_FEASIBLE_ROUTE"
    assert water_result.path == []
    assert any(segment.reason == "start_or_target_obstacle" for segment in water_result.blocked_segments)

    restricted_result = evaluate_route_safety(
        RouteSafetyRequest(
            start_latitude=start_lat,
            start_longitude=start_lon,
            target_latitude=target_lat,
            target_longitude=target_lon,
            elevation_m=elevation,
            slope_deg=slope,
            fuel=fuel,
            restricted_cells=[[10, 5]],
            fire_arrival_grid=_fire_grid(999.0),
        )
    )
    assert restricted_result.status == "WARNING"
    assert restricted_result.restricted_segments


def test_route_safety_api_contract():
    start_lat, start_lon = _center(20, 28)
    target_lat, target_lon = _center(24, 30)
    response = client.post(
        "/api/v1/routes/safety",
        json={
            "start_latitude": start_lat,
            "start_longitude": start_lon,
            "target_latitude": target_lat,
            "target_longitude": target_lon,
            "hazard_arrival_min": 120,
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "SAFE"
    assert body["algorithm"] == "terrain_aware_astar"
    assert body["path"]
    assert body["distance_m"] > 0
    assert body["safety_margin_minutes"] == 10.0
    assert body["hazard_exposure"] == 0.0
    assert "blocked_segments" in body and "explanation" in body
