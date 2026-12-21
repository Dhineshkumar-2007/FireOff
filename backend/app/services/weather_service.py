"""Weather input validation and staleness handling.

FireOff does not call paid or external weather APIs at runtime. Weather values
supplied by an operator or cached synchronisation are validated and labelled.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


def validate_weather(payload: dict[str, Any]) -> dict[str, Any]:
    cleaned: dict[str, Any] = {}
    numeric = {
        "temperature_c": (-50, 70),
        "relative_humidity": (0, 100),
        "wind_speed_kmh": (0, 200),
        "wind_direction_deg": (0, 360),
        "rainfall_mm": (0, 1000),
        "consecutive_dry_days": (0, 365),
    }
    for key, (low, high) in numeric.items():
        value = payload.get(key)
        if value is None:
            cleaned[key] = None
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            cleaned[key] = None
            continue
        cleaned[key] = number if low <= number <= high else None

    observed_at = payload.get("observed_at")
    if observed_at:
        try:
            parsed = datetime.fromisoformat(str(observed_at).replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            cleaned["observed_at"] = parsed.astimezone(timezone.utc)
        except ValueError:
            cleaned["observed_at"] = None
    else:
        cleaned["observed_at"] = None

    present = [key for key, value in cleaned.items() if key != "observed_at" and value is not None]
    cleaned["source"] = payload.get("source") or ("OPERATOR_INPUT" if present else "UNKNOWN")
    cleaned["data_status"] = "OBSERVED_INPUT" if present else "MISSING"
    return cleaned


def weather_quality(weather: dict[str, Any]) -> dict[str, Any]:
    missing = [
        key
        for key in (
            "temperature_c",
            "relative_humidity",
            "wind_speed_kmh",
            "rainfall_mm",
            "consecutive_dry_days",
        )
        if weather.get(key) is None
    ]
    return {
        "status": "UNKNOWN" if len(missing) >= 4 else "PARTIAL" if missing else "COMPLETE",
        "missing": missing,
        "last_observation": weather.get("observed_at"),
        "note": "No live weather feed is implied; values are operator/cache supplied.",
    }
