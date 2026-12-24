"""Terrain context helpers derived from validated local grid inputs."""

from __future__ import annotations

from typing import Any


FUEL_RISK = {
    "eucalyptus": 0.9,
    "grassland": 0.62,
    "shola": 0.22,
    "agriculture": 0.4,
    "water": 0.0,
    "safe_exit": 0.05,
    "other": 0.45,
}


def validate_terrain(payload: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, low, high in (
        ("elevation_m", -500, 9000),
        ("slope_deg", 0, 90),
        ("aspect_deg", 0, 360),
    ):
        value = payload.get(key)
        try:
            number = float(value) if value is not None else None
        except (TypeError, ValueError):
            number = None
        result[key] = number if number is not None and low <= number <= high else None

    land_cover = str(payload.get("land_cover") or "").strip().lower() or None
    result["land_cover"] = land_cover
    result["fuel_load_factor"] = FUEL_RISK.get(land_cover or "other", 0.45)
    result["data_status"] = (
        "LOCAL_GRID_INPUT"
        if any(result[key] is not None for key in ("elevation_m", "slope_deg", "aspect_deg"))
        else "MISSING"
    )
    return result
