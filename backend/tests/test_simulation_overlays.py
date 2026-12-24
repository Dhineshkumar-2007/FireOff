from __future__ import annotations

import pytest

from backend.app.simulation.fire_simulator import GRID_SIZE, run_simulation


def _base_payload() -> dict:
    return {
        "scenarios": [
            {
                "name": "base",
                "ignition_x": 20,
                "ignition_y": 28,
                "wind_speed_kmh": 25,
                "duration_min": 60,
            },
            {
                "name": "windy",
                "ignition_x": 20,
                "ignition_y": 28,
                "wind_speed_kmh": 40,
                "duration_min": 60,
            },
        ]
    }


def test_environment_overlays_and_comparison_delta():
    dry = run_simulation({**_base_payload(), "relative_humidity": 5})
    humid = run_simulation({**_base_payload(), "relative_humidity": 95})
    dry_cells = dry["scenarios"][0]["summary"]["burning_cells"]
    humid_cells = humid["scenarios"][0]["summary"]["burning_cells"]
    assert dry_cells > humid_cells
    assert dry["data_status"] == "SIMULATED"
    assert dry["data_provenance"] == "SIMULATION"
    assert dry["overlay_summary"]["relative_humidity"] == 5
    assert dry["scenarios"][0]["model_parameters"]["environment_notes"]

    dry_fuel = run_simulation({**_base_payload(), "fuel_moisture_pct": 5})
    wet_fuel = run_simulation({**_base_payload(), "fuel_moisture_pct": 60})
    assert (
        dry_fuel["scenarios"][0]["summary"]["burning_cells"]
        > wet_fuel["scenarios"][0]["summary"]["burning_cells"]
    )

    hot = run_simulation({**_base_payload(), "temperature_c": 42})
    cold = run_simulation({**_base_payload(), "temperature_c": 10})
    assert hot["scenarios"][0]["summary"]["burning_cells"] >= cold["scenarios"][0]["summary"]["burning_cells"]

    comparison = dry["comparison"]
    assert len(comparison) == 2
    assert comparison[0]["burning_cells_delta_vs_first"] == 0
    assert comparison[1]["burning_cells_delta_vs_first"] == (
        comparison[1]["burning_cells"] - comparison[0]["burning_cells"]
    )


def test_blocked_and_restricted_cells_and_custom_terrain():
    blocked = [
        [x, y]
        for y in range(GRID_SIZE)
        for x in range(GRID_SIZE)
        if abs(x - 20) <= 1 and abs(y - 28) <= 1 and (x, y) != (20, 28)
    ]
    payload = _base_payload()
    payload["blocked_cells"] = blocked
    payload["restricted_cells"] = [[20, 28]]
    result = run_simulation(payload)
    first = result["scenarios"][0]
    assert first["summary"]["burning_cells"] == 1
    assert first["model_parameters"]["blocked_cell_count"] == len(blocked)
    assert first["restricted_cells"] == [[20, 28]]
    assert result["overlay_summary"]["blocked_cell_count"] == len(blocked)

    elevation = [[100.0] * GRID_SIZE for _ in range(GRID_SIZE)]
    slope = [[5.0] * GRID_SIZE for _ in range(GRID_SIZE)]
    fuel = [["grassland"] * GRID_SIZE for _ in range(GRID_SIZE)]
    custom = run_simulation(
        {
            "scenarios": [_base_payload()["scenarios"][0]],
            "elevation_m": elevation,
            "slope_deg": slope,
            "fuel": fuel,
        }
    )
    assert custom["scenarios"][0]["terrain_provenance"] == "OPERATOR_INPUT"
    assert custom["overlay_summary"]["has_custom_elevation"] is True
    assert custom["overlay_summary"]["has_custom_fuel"] is True


def test_invalid_overlays_rejected():
    payload = _base_payload()
    payload["elevation_m"] = [[0.0] * 5]
    with pytest.raises(ValueError):
        run_simulation(payload)

    payload = _base_payload()
    payload["blocked_cells"] = [[40, 40]]
    with pytest.raises(ValueError):
        run_simulation(payload)

    payload = _base_payload()
    payload["blocked_cells"] = [[20, 28]]
    with pytest.raises(ValueError):
        run_simulation(payload)
