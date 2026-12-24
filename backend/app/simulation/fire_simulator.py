"""Simplified, deterministic wildfire spread simulator.

This is a decision-support digital twin, not a validated physical fire model.
Wildfire occurrence probabilities are deliberately NOT used as spread speed:
the simulator only consumes wind, slope, fuel, moisture and time inputs.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from ..config import settings

GRID_SIZE = settings.grid_size
CELL_METRES = settings.cell_metres

FUEL_SPREAD = {
    "eucalyptus": 1.0,
    "grassland": 0.78,
    "shola": 0.28,
    "agriculture": 0.55,
    "water": 0.0,
    "safe_exit": 0.05,
    "other": 0.6,
}

MODEL_BASIS = "SIMPLIFIED_GUIDANCE_MODEL_NOT_VALIDATED"


@dataclass(frozen=True)
class Scenario:
    name: str
    ignition_x: int
    ignition_y: int
    wind_speed_kmh: float
    wind_direction_deg: float
    duration_min: int


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def grid_from_latlon(latitude: float, longitude: float) -> tuple[int, int]:
    """Map coordinates onto the 40x40 Mudumalai-04 mesh (same rules as frontend)."""
    bbox = settings.sector_bbox
    lat_span = bbox["max_lat"] - bbox["min_lat"]
    lon_span = bbox["max_lon"] - bbox["min_lon"]
    if lat_span <= 0 or lon_span <= 0:
        raise ValueError("invalid sector bounding box configuration")
    lon_t = (longitude - bbox["min_lon"]) / lon_span
    lat_t = (bbox["max_lat"] - latitude) / lat_span
    x = int(math.floor(lon_t * GRID_SIZE))
    y = int(math.floor(lat_t * GRID_SIZE))
    return int(_clamp(x, 0, GRID_SIZE - 1)), int(_clamp(y, 0, GRID_SIZE - 1))


def default_terrain() -> tuple[list[list[float]], list[list[float]], list[list[str]]]:
    """Public accessor for the modelled scenario terrain grids."""
    return _synthetic_terrain()


def _synthetic_terrain() -> tuple[list[list[float]], list[list[float]], list[list[str]]]:
    """Modelled scenario terrain (not observed elevation) for the Mudumalai-04 mesh."""
    elevation: list[list[float]] = []
    slope: list[list[float]] = []
    fuel: list[list[str]] = []
    for y in range(GRID_SIZE):
        elevation_row: list[float] = []
        slope_row: list[float] = []
        fuel_row: list[str] = []
        for x in range(GRID_SIZE):
            base = 2080 + 3.2 * x + 1.8 * y + 42 * math.sin(x / 6.0) + 28 * math.cos(y / 7.0)
            ravine = max(0.0, 6 - abs(x - ((GRID_SIZE - 1) - y)))
            elevation_value = base - 8 * ravine
            elevation_row.append(round(elevation_value, 2))
            slope_row.append(round(4 + ravine * 1.9 + abs(math.sin((x + y) / 4.0)) * 12, 2))
            if abs(x - ((GRID_SIZE - 1) - y)) <= 1:
                fuel_value = "water"
            elif x < 14:
                fuel_value = "eucalyptus"
            elif x > 26:
                fuel_value = "shola"
            else:
                fuel_value = "grassland"
            if (x == 4 and y == 37) or (x == 35 and y == 37):
                fuel_value = "safe_exit"
            fuel_row.append(fuel_value)
        elevation.append(elevation_row)
        slope.append(slope_row)
        fuel.append(fuel_row)
    return elevation, slope, fuel


def _wind_alignment(wind_deg: float, dx: int, dy: int) -> float:
    # 0 degrees blows north (decreasing y), matching the frontend convention.
    wind_x = math.sin(math.radians(wind_deg))
    wind_y = -math.cos(math.radians(wind_deg))
    length = math.hypot(dx, dy) or 1.0
    return (wind_x * dx + wind_y * dy) / length


def _validate_grid(name: str, grid: Any) -> list[list[Any]]:
    if not isinstance(grid, list) or len(grid) != GRID_SIZE:
        raise ValueError(f"{name} must be a {GRID_SIZE}x{GRID_SIZE} row-major array")
    result: list[list[Any]] = []
    for row in grid:
        if not isinstance(row, list) or len(row) != GRID_SIZE:
            raise ValueError(f"{name} must be a {GRID_SIZE}x{GRID_SIZE} row-major array")
        result.append(list(row))
    return result


def _validate_numeric_grid(name: str, grid: Any) -> list[list[float]]:
    rows = _validate_grid(name, grid)
    output: list[list[float]] = []
    for y, row in enumerate(rows):
        converted: list[float] = []
        for x, value in enumerate(row):
            try:
                number = float(value)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"{name}[{y}][{x}] is not numeric") from exc
            if not math.isfinite(number):
                raise ValueError(f"{name}[{y}][{x}] must be finite")
            converted.append(number)
        output.append(converted)
    return output


def _environment_multiplier(
    *,
    relative_humidity: float | None = None,
    temperature_c: float | None = None,
    fuel_moisture_pct: float | None = None,
) -> tuple[float, list[str]]:
    """Heuristic moisture/temperature multiplier; NOT physically validated."""
    multiplier = 1.0
    notes: list[str] = []
    if fuel_moisture_pct is not None:
        multiplier *= _clamp(1.25 - float(fuel_moisture_pct) / 60.0, 0.35, 1.55)
        notes.append(f"fuel_moisture_pct={float(fuel_moisture_pct):.1f}")
    if relative_humidity is not None:
        multiplier *= _clamp(1.15 - float(relative_humidity) * 0.0045, 0.6, 1.15)
        notes.append(f"relative_humidity={float(relative_humidity):.1f}")
    if temperature_c is not None:
        multiplier *= _clamp(0.85 + (float(temperature_c) - 30.0) * 0.012, 0.7, 1.25)
        notes.append(f"temperature_c={float(temperature_c):.1f}")
    return _clamp(multiplier, 0.25, 1.8), notes


def run_one_scenario(
    scenario: Scenario,
    elevation: list[list[float]] | None = None,
    slope: list[list[float]] | None = None,
    fuel: list[list[str]] | None = None,
    weather_series: list[dict[str, Any]] | None = None,
    time_step_min: float = 5.0,
    seed: int = 17,
    *,
    relative_humidity: float | None = None,
    temperature_c: float | None = None,
    fuel_moisture_pct: float | None = None,
    blocked_cells: set[tuple[int, int]] | None = None,
    restricted_cells: set[tuple[int, int]] | None = None,
) -> dict[str, Any]:
    """Run one ignition scenario and return gridded simulated outputs."""
    if not 0 <= scenario.ignition_x < GRID_SIZE or not 0 <= scenario.ignition_y < GRID_SIZE:
        raise ValueError("ignition cell outside 40x40 grid")
    if scenario.duration_min <= 0 or scenario.duration_min > 720:
        raise ValueError("duration_min must be between 1 and 720")
    if scenario.wind_speed_kmh < 0 or scenario.wind_speed_kmh > 200:
        raise ValueError("wind_speed_kmh must be between 0 and 200")
    if time_step_min <= 0:
        raise ValueError("time_step_min must be positive")

    default_elevation, default_slope, default_fuel = _synthetic_terrain()
    terrain_provenance = "SYNTHETIC_DEMO"
    if elevation is not None or slope is not None or fuel is not None:
        terrain_provenance = "OPERATOR_INPUT"
    elevation = _validate_numeric_grid("elevation", elevation) if elevation is not None else default_elevation
    slope = _validate_numeric_grid("slope", slope) if slope is not None else default_slope
    if fuel is not None:
        fuel = _validate_grid("fuel", fuel)
    else:
        fuel = default_fuel

    blocked = set(blocked_cells or set())
    restricted = set(restricted_cells or set())
    for x, y in blocked | restricted:
        if not (0 <= x < GRID_SIZE and 0 <= y < GRID_SIZE):
            raise ValueError("blocked/restricted cell outside 40x40 grid")
    if (scenario.ignition_x, scenario.ignition_y) in blocked:
        raise ValueError("ignition cell cannot be blocked")

    base_multiplier, env_notes = _environment_multiplier(
        relative_humidity=relative_humidity,
        temperature_c=temperature_c,
        fuel_moisture_pct=fuel_moisture_pct,
    )

    arrival = [[math.inf] * GRID_SIZE for _ in range(GRID_SIZE)]
    arrival[scenario.ignition_y][scenario.ignition_x] = 0.0
    ember = [[0.0] * GRID_SIZE for _ in range(GRID_SIZE)]
    steps = max(1, math.ceil(scenario.duration_min / time_step_min))

    for step in range(steps):
        current_min = step * time_step_min
        wind_speed, wind_deg = scenario.wind_speed_kmh, scenario.wind_direction_deg
        step_multiplier = base_multiplier
        if weather_series:
            applicable = [
                item for item in weather_series if float(item.get("at_min", 0)) <= current_min
            ]
            if applicable:
                latest = applicable[-1]
                wind_speed = float(latest.get("wind_speed_kmh", wind_speed))
                wind_deg = float(latest.get("wind_direction_deg", wind_deg))
                step_multiplier, _ = _environment_multiplier(
                    relative_humidity=latest.get(
                        "relative_humidity", relative_humidity
                    ),
                    temperature_c=latest.get("temperature_c", temperature_c),
                    fuel_moisture_pct=latest.get(
                        "fuel_moisture_pct", fuel_moisture_pct
                    ),
                )

        frontier = [
            (x, y)
            for y in range(GRID_SIZE)
            for x in range(GRID_SIZE)
            if 0 <= arrival[y][x] <= current_min + 1e-6
        ]
        for x, y in frontier:
            source_fuel = str(fuel[y][x])
            if FUEL_SPREAD.get(source_fuel, 0.6) <= 0:
                continue
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nx, ny = x + dx, y + dy
                    if not (0 <= nx < GRID_SIZE and 0 <= ny < GRID_SIZE):
                        continue
                    if (nx, ny) in blocked:
                        continue
                    target_fuel = str(fuel[ny][nx])
                    fuel_factor = FUEL_SPREAD.get(target_fuel, 0.6)
                    if fuel_factor <= 0:
                        continue
                    alignment = _wind_alignment(wind_deg, dx, dy)
                    wind_factor = 0.5 + 0.055 * wind_speed * alignment
                    wind_factor = _clamp(wind_factor, 0.18, 2.6)
                    climb = elevation[ny][nx] - elevation[y][x]
                    slope_factor = _clamp(1 + climb / 22.0, 0.7, 2.0)
                    spread_rate = _clamp(
                        fuel_factor * wind_factor * slope_factor * step_multiplier,
                        0.05,
                        2.8,
                    )
                    # 100 m cell / (spread_rate m/min equivalent)
                    travel_min = CELL_METRES / (spread_rate * 6.0)
                    candidate = arrival[y][x] + travel_min
                    if candidate < arrival[ny][nx] and candidate <= scenario.duration_min:
                        arrival[ny][nx] = candidate

                    # Ember spotting is downwind only and never crosses water/blocked cells.
                    if alignment > 0.75 and wind_speed >= 18 and target_fuel != "water":
                        ember_distance = int(2 + wind_speed / 12)
                        ex = nx + dx * ember_distance
                        ey = ny + dy * ember_distance
                        if 0 <= ex < GRID_SIZE and 0 <= ey < GRID_SIZE:
                            if (
                                fuel[ey][ex] != "water"
                                and (ex, ey) not in blocked
                                and arrival[ey][ex] == math.inf
                            ):
                                ember[ey][ex] = max(
                                    ember[ey][ex],
                                    _clamp((alignment - 0.7) * wind_speed / 30, 0, 0.95),
                                )

    burn = [
        [
            _clamp(1 - arrival[y][x] / max(1.0, scenario.duration_min), 0, 1)
            if math.isfinite(arrival[y][x])
            else 0.0
            for x in range(GRID_SIZE)
        ]
        for y in range(GRID_SIZE)
    ]
    trap = [
        [
            bool(
                slope[y][x] > 24
                and fuel[y][x] != "water"
                and fuel[y][x] != "safe_exit"
                and not math.isfinite(arrival[y][x])
                and abs(x - ((GRID_SIZE - 1) - y)) <= 5
            )
            for x in range(GRID_SIZE)
        ]
        for y in range(GRID_SIZE)
    ]

    burning_cells = sum(1 for row in burn for value in row if value > 0.2)
    ember_cells = sum(1 for row in ember for value in row if value > 0.2)
    trap_cells = sum(1 for row in trap for cell in row if cell)

    return {
        "name": scenario.name,
        "ignition": {"x": scenario.ignition_x, "y": scenario.ignition_y},
        "wind_speed_kmh": scenario.wind_speed_kmh,
        "wind_direction_deg": scenario.wind_direction_deg,
        "duration_min": scenario.duration_min,
        "simulated": True,
        "data_provenance": "SIMULATION",
        "occurrence_model_used_for_spread": False,
        "model_basis": MODEL_BASIS,
        "terrain_provenance": terrain_provenance,
        "model_parameters": {
            "relative_humidity": relative_humidity,
            "temperature_c": temperature_c,
            "fuel_moisture_pct": fuel_moisture_pct,
            "moisture_temperature_multiplier": round(base_multiplier, 3),
            "environment_notes": env_notes,
            "blocked_cell_count": len(blocked),
            "restricted_cell_count": len(restricted),
            "time_step_min": time_step_min,
        },
        "blocked_cells": sorted([list(cell) for cell in blocked]),
        "restricted_cells": sorted([list(cell) for cell in restricted]),
        "burn_probability": burn,
        "ember_probability": ember,
        "arrival_time_min": [
            [None if math.isinf(value) else round(value, 2) for value in row]
            for row in arrival
        ],
        "trap_cells": trap,
        "summary": {
            "burning_cells": burning_cells,
            "burning_hectares": burning_cells,
            "ember_cells": ember_cells,
            "trap_cells": trap_cells,
            "grid_size": GRID_SIZE,
            "cell_metres": CELL_METRES,
        },
        "seed": seed,
    }


def _cell_set(raw: Any) -> set[tuple[int, int]]:
    cells: set[tuple[int, int]] = set()
    for entry in raw or []:
        if not isinstance(entry, (list, tuple)) or len(entry) != 2:
            raise ValueError("cell overlays must be [x, y] pairs")
        try:
            x, y = int(entry[0]), int(entry[1])
        except (TypeError, ValueError) as exc:
            raise ValueError("cell overlays must contain integers") from exc
        if not (0 <= x < GRID_SIZE and 0 <= y < GRID_SIZE):
            raise ValueError("cell overlay outside 40x40 grid")
        cells.add((x, y))
    return cells


def run_simulation(payload: dict[str, Any]) -> dict[str, Any]:
    """Run one or more scenarios through the simplified simulator."""
    scenarios_payload = payload.get("scenarios")
    if not scenarios_payload:
        scenarios_payload = [payload]

    elevation = (
        _validate_numeric_grid("elevation_m", payload["elevation_m"])
        if payload.get("elevation_m") is not None
        else None
    )
    slope = (
        _validate_numeric_grid("slope_deg", payload["slope_deg"])
        if payload.get("slope_deg") is not None
        else None
    )
    fuel = (
        _validate_grid("fuel", payload["fuel"]) if payload.get("fuel") is not None else None
    )
    blocked = _cell_set(payload.get("blocked_cells"))
    restricted = _cell_set(payload.get("restricted_cells"))
    env = {
        "relative_humidity": payload.get("relative_humidity"),
        "temperature_c": payload.get("temperature_c"),
        "fuel_moisture_pct": payload.get("fuel_moisture_pct"),
    }

    scenarios: list[Scenario] = []
    for index, item in enumerate(scenarios_payload):
        origin_x = item.get("ignition_x")
        origin_y = item.get("ignition_y")
        if origin_x is None or origin_y is None:
            lat = float(item.get("latitude", 11.6114))
            lon = float(item.get("longitude", 76.4752))
            origin_x, origin_y = grid_from_latlon(lat, lon)
        scenarios.append(
            Scenario(
                name=str(item.get("name") or f"scenario-{index + 1}"),
                ignition_x=int(origin_x),
                ignition_y=int(origin_y),
                wind_speed_kmh=float(item.get("wind_speed_kmh", 15)),
                wind_direction_deg=float(item.get("wind_direction_deg", 0)),
                duration_min=int(item.get("duration_min", 30)),
            )
        )

    weather_series = payload.get("weather_series") or []
    outputs = [
        run_one_scenario(
            scenario,
            elevation=elevation,
            slope=slope,
            fuel=fuel,
            weather_series=weather_series,
            time_step_min=float(payload.get("time_step_min", 5)),
            blocked_cells=blocked,
            restricted_cells=restricted,
            **env,
        )
        for scenario in scenarios
    ]

    comparison: list[dict[str, Any]] = []
    if outputs:
        baseline = outputs[0]["summary"]["burning_cells"]
        for output in outputs:
            burning = output["summary"]["burning_cells"]
            comparison.append(
                {
                    "name": output["name"],
                    "burning_cells": burning,
                    "burning_cells_delta_vs_first": burning - baseline,
                    "ember_cells": output["summary"]["ember_cells"],
                    "trap_cells": output["summary"]["trap_cells"],
                    "wind_speed_kmh": output["wind_speed_kmh"],
                }
            )

    return {
        "source": "SIMULATION",
        "data_status": "SIMULATED",
        "data_provenance": "SIMULATION",
        "scenario_count": len(outputs),
        "scenarios": outputs,
        "comparison": comparison,
        "overlay_summary": {
            "has_custom_elevation": elevation is not None,
            "has_custom_slope": slope is not None,
            "has_custom_fuel": fuel is not None,
            "blocked_cell_count": len(blocked),
            "restricted_cell_count": len(restricted),
            "relative_humidity": env["relative_humidity"],
            "temperature_c": env["temperature_c"],
            "fuel_moisture_pct": env["fuel_moisture_pct"],
        },
        "note": (
            "Simplified spread guidance. Not a validated fire progression model; "
            "never interpret as an active-fire observation."
        ),
    }
