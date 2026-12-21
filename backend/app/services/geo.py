"""Geographic validation helpers shared by API adapters."""

from __future__ import annotations

import math
from typing import Any

from ..config import settings


def in_nilgiris(latitude: float, longitude: float) -> bool:
    bbox = settings.nilgiris_bbox
    return (
        bbox["min_lat"] <= latitude <= bbox["max_lat"]
        and bbox["min_lon"] <= longitude <= bbox["max_lon"]
    )


def enrich_record(record: dict[str, Any]) -> dict[str, Any]:
    """Add geographic quality flags without mutating the request model."""
    enriched = dict(record)
    lat = enriched.get("latitude")
    lon = enriched.get("longitude")
    flags: list[str] = list(enriched.get("data_quality") or [])
    if lat is None or lon is None or not math.isfinite(float(lat)) or not math.isfinite(float(lon)):
        flags.append("invalid_coordinates")
    elif not in_nilgiris(float(lat), float(lon)):
        flags.append("outside_nilgiris_aoi")
    enriched["data_quality"] = flags
    enriched["cell_id"] = enriched.get("cell_id") or f"{lat:.5f}:{lon:.5f}"
    return enriched
