from __future__ import annotations

import pytest

from backend.app.simulation.fire_simulator import (
    Scenario,
    grid_from_latlon,
    run_one_scenario,
    run_simulation,
)


def test_grid_mapping_matches_mudumalai_sector():
    assert grid_from_latlon(11.6114, 76.4752) == (20, 28)
    assert grid_from_latlon(11.601, 76.4564) == (0, 39)
    assert grid_from_latlon(11.637, 76.4931) == (39, 0)


def test_fire_progression_and_wind_change():
    payload = {
        "scenarios": [
            {"name": "calm", "ignition_x": 20, "ignition_y": 28, "wind_speed_kmh": 0, "duration_min": 30},
            {"name": "windy", "ignition_x": 20, "ignition_y": 28, "wind_speed_kmh": 40, "duration_min": 30},
        ]
    }
    result = run_simulation(payload)
    calm = result["scenarios"][0]["summary"]["burning_cells"]
    windy = result["scenarios"][1]["summary"]["burning_cells"]
    assert result["data_status"] == "SIMULATED"
    assert calm > 0
    assert windy > calm

    changing = run_simulation(
        {
            "scenarios": [
                {
                    "name": "change",
                    "ignition_x": 20,
                    "ignition_y": 28,
                    "wind_speed_kmh": 5,
                    "duration_min": 30,
                }
            ],
            "weather_series": [
                {"at_min": 0, "wind_speed_kmh": 5, "wind_direction_deg": 0},
                {"at_min": 15, "wind_speed_kmh": 45, "wind_direction_deg": 90},
            ],
        }
    )
    assert changing["scenarios"][0]["wind_speed_kmh"] == 5


def test_invalid_parameters_rejected():
    with pytest.raises(ValueError):
        run_one_scenario(Scenario("bad", 99, 28, 10, 0, 30))
    with pytest.raises(ValueError):
        run_one_scenario(Scenario("bad", 20, 28, 10, 0, 0))
