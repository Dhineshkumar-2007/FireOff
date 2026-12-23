"""Active-fire data adapters for FSI, NASA FIRMS VIIRS and MODIS.

All records produced here are OBSERVED detections. Detection confidence is
source-specific and is never converted into a future wildfire probability.
"""

from __future__ import annotations

import csv
import io
import json
import math
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable

from ..config import settings
from ..logging_config import logger
from ..schemas.incident import Incident, IncidentQuery

LAT_LON_RE = re.compile(
    r"(?:lat(?:itude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?))[\s,;/-]+"
    r"(?:lon(?:gitude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?))",
    re.I,
)


def _parse_time(value: Any) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    else:
        text = str(value or "").strip()
        if not text:
            raise ValueError("missing observation timestamp")
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _in_sector(latitude: float, longitude: float) -> bool:
    bbox = settings.sector_bbox
    return (
        bbox["min_lat"] <= latitude <= bbox["max_lat"]
        and bbox["min_lon"] <= longitude <= bbox["max_lon"]
    )


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def normalise_detection(payload: dict[str, Any], source: str) -> Incident:
    """Validate, geo-filter and normalise one raw detection."""
    try:
        latitude = float(payload["latitude"])
        longitude = float(payload["longitude"])
        observed_at = _parse_time(payload.get("observed_at") or payload.get("acquired_at"))
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError(f"invalid detection coordinates/time: {exc}") from exc

    if not math.isfinite(latitude) or not math.isfinite(longitude):
        raise ValueError("non-finite detection coordinates")
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        raise ValueError("coordinates outside valid geographic range")
    if not _in_sector(latitude, longitude):
        raise ValueError(f"detection outside {settings.sector_name} area of interest")

    confidence = payload.get("detection_confidence") or payload.get("confidence")
    if confidence is not None:
        try:
            confidence = float(confidence)
        except (TypeError, ValueError):
            confidence = None
        if confidence is not None and not 0 <= confidence <= 1:
            confidence = None

    received = datetime.now(timezone.utc)
    rounded_lat = round(latitude, 4)
    rounded_lon = round(longitude, 4)
    stamp = observed_at.strftime("%Y%m%dT%H%M%SZ")
    incident_id = f"{source}-{rounded_lat}-{rounded_lon}-{stamp}"
    quality = []
    if confidence is None:
        quality.append("source_confidence_missing")
    if observed_at < received - timedelta(days=30):
        quality.append("old_observation")
    if observed_at > received + timedelta(minutes=10):
        quality.append("future_timestamp")

    return Incident(
        incident_id=incident_id,
        latitude=latitude,
        longitude=longitude,
        observed_at=observed_at,
        source=source,  # type: ignore[arg-type]
        detection_confidence=confidence,
        detection_type=str(payload.get("detection_type") or "thermal_anomaly"),
        status=str(payload.get("status") or "new"),  # type: ignore[arg-type]
        raw_payload=payload,
        received_at=received,
        last_updated_at=received,
        quality_flags=quality,
    )


def parse_fsi_text(text: str) -> list[dict[str, Any]]:
    """Extract one or more lat/lon pairs from an FSI SMS or text report."""
    matches = LAT_LON_RE.findall(text or "")
    now = datetime.now(timezone.utc)
    return [
        {
            "latitude": float(lat),
            "longitude": float(lon),
            "observed_at": now.isoformat(),
            "detection_type": "fsi_text_observation",
            "source": "FSI",
            "raw_text": text,
        }
        for lat, lon in matches
    ]


def parse_firms_payload(source: str, text: str, filename: str | None = None) -> list[dict[str, Any]]:
    """Parse NASA FIRMS CSV/JSON for VIIRS or MODIS."""
    stripped = (text or "").strip()
    if not stripped:
        return []
    if stripped.startswith("[") or stripped.startswith("{"):
        data = json.loads(stripped)
        rows = data if isinstance(data, list) else [data]
        return [row for row in rows if isinstance(row, dict)]

    reader = csv.DictReader(io.StringIO(stripped))
    records: list[dict[str, Any]] = []
    for row in reader:
        normalised = {
            str(key).strip().lower().replace(" ", "_"): value for key, value in row.items()
        }
        lat = normalised.get("latitude") or normalised.get("lat")
        lon = normalised.get("longitude") or normalised.get("lon")
        acquired = (
            normalised.get("acquired_at")
            or normalised.get("acq_date")
            or normalised.get("observation_time")
        )
        if acquired and normalised.get("acq_time"):
            raw_time = str(normalised["acq_time"]).strip().zfill(4)
            acquired = f"{acquired}T{raw_time[:2]}:{raw_time[2:4]}:00+00:00"
        confidence = normalised.get("confidence") or normalised.get("detection_confidence")
        records.append(
            {
                "latitude": lat,
                "longitude": lon,
                "observed_at": acquired,
                "detection_confidence": confidence,
                "detection_type": f"{source.lower()}_thermal_anomaly",
                "filename": filename,
            }
        )
    return records


def deduplicate(incidents: Iterable[Incident]) -> list[Incident]:
    """Drop repeat detections within 500 m and 90 minutes per source."""
    kept: list[Incident] = []
    for incident in sorted(incidents, key=lambda item: item.observed_at):
        duplicate = False
        for existing in kept:
            if existing.source != incident.source:
                continue
            if abs((existing.observed_at - incident.observed_at).total_seconds()) > 90 * 60:
                continue
            if (
                _haversine_m(
                    existing.latitude,
                    existing.longitude,
                    incident.latitude,
                    incident.longitude,
                )
                <= 500
            ):
                duplicate = True
                break
        if not duplicate:
            kept.append(incident)
    return kept


def cluster_incidents(incidents: list[Incident]) -> list[Incident]:
    """Group nearby same-source detections into a simple temporal cluster."""
    parent = list(range(len(incidents)))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for i, first in enumerate(incidents):
        for j in range(i + 1, len(incidents)):
            second = incidents[j]
            if first.source != second.source:
                continue
            if abs((first.observed_at - second.observed_at).total_seconds()) > 3 * 3600:
                continue
            if (
                _haversine_m(
                    first.latitude,
                    first.longitude,
                    second.latitude,
                    second.longitude,
                )
                <= 1500
            ):
                union(i, j)

    groups: dict[int, list[int]] = {}
    for index in range(len(incidents)):
        groups.setdefault(find(index), []).append(index)
    for members in groups.values():
        if len(members) < 2:
            continue
        cluster_id = f"cluster-{incidents[members[0]].incident_id}"
        for index in members:
            incidents[index].cluster_id = cluster_id
    return incidents


class IncidentStore:
    """Append-only JSONL history with in-memory query helpers."""

    def __init__(self, path: Path | None = None) -> None:
        self.path = path or settings.incident_store
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def read(self) -> list[Incident]:
        if not self.path.exists():
            return []
        incidents: list[Incident] = []
        for line in self.path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                incidents.append(Incident.model_validate_json(line))
            except Exception as exc:  # pragma: no cover - defensive corrupt line guard
                logger.warning("Skipping invalid incident row: %s", exc)
        return incidents

    def replace(self, incidents: list[Incident]) -> list[Incident]:
        payload = "\n".join(item.model_dump_json() for item in incidents)
        self.path.write_text(payload + ("\n" if payload else ""), encoding="utf-8")
        return incidents

    def merge(self, incoming: Iterable[Incident]) -> list[Incident]:
        existing = {item.incident_id: item for item in self.read()}
        for item in incoming:
            current = existing.get(item.incident_id)
            if current:
                current.last_updated_at = item.last_updated_at
                current.status = item.status
            else:
                existing[item.incident_id] = item
        incidents = cluster_incidents(deduplicate(existing.values()))
        return self.replace(incidents)

    def query(self, query: IncidentQuery) -> tuple[list[Incident], bool]:
        incidents = self.read()
        if query.source:
            incidents = [item for item in incidents if item.source == query.source]
        if query.status:
            incidents = [item for item in incidents if item.status == query.status]
        if query.from_time:
            incidents = [item for item in incidents if item.observed_at >= query.from_time]
        if query.to_time:
            incidents = [item for item in incidents if item.observed_at <= query.to_time]
        incidents.sort(key=lambda item: item.observed_at, reverse=True)
        limited = incidents[: query.limit]
        newest = max((item.observed_at for item in limited), default=None)
        stale = bool(newest and datetime.now(timezone.utc) - newest > timedelta(hours=6))
        return limited, stale


def ingest(source: str, text: str, filename: str | None = None) -> list[Incident]:
    """Normalise, validate and store source observations."""
    if source == "FSI":
        raw = parse_fsi_text(text)
    elif source in ("VIIRS", "MODIS"):
        raw = parse_firms_payload(source, text, filename)
    else:
        raise ValueError(f"Unsupported source: {source}")

    accepted: list[Incident] = []
    errors: list[str] = []
    for payload in raw:
        try:
            accepted.append(normalise_detection(payload, source))
        except (ValueError, KeyError) as exc:
            errors.append(str(exc))
    if errors:
        logger.info("Rejected %d invalid detections from %s: %s", len(errors), source, errors[:3])
    if not accepted:
        return []
    return IncidentStore().merge(accepted)
