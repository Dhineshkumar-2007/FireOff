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

LIFECYCLE_STATUSES = (
    "DETECTED",
    "UNDER_REVIEW",
    "VERIFIED",
    "ACTIVE",
    "CONTAINED",
    "CLOSED",
    "UNCONFIRMED",
)

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "DETECTED": {"UNDER_REVIEW", "UNCONFIRMED", "VERIFIED", "CLOSED"},
    "UNCONFIRMED": {"UNDER_REVIEW", "DETECTED", "CLOSED"},
    "UNDER_REVIEW": {"VERIFIED", "UNCONFIRMED", "DETECTED", "CLOSED"},
    "VERIFIED": {"ACTIVE", "CLOSED", "UNDER_REVIEW"},
    "ACTIVE": {"CONTAINED", "CLOSED"},
    "CONTAINED": {"CLOSED", "ACTIVE"},
    "CLOSED": set(),
}

LEGACY_STATUS_FOR_LIFECYCLE = {
    "DETECTED": "new",
    "UNCONFIRMED": "new",
    "UNDER_REVIEW": "new",
    "VERIFIED": "new",
    "ACTIVE": "tracked",
    "CONTAINED": "contained",
    "CLOSED": "closed",
}


def _parse_time(value: Any) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    else:
        text = str(value or "").strip()
        if not text:
            raise ValueError("missing observation timestamp")
        if "/" in text and text.count("/") == 2:
            text = text.replace("/", "-")
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            parsed = datetime.strptime(text, "%Y-%m-%d %H:%M:%S")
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


def _optional_float(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, str):
        cleaned = value.strip().lower()
        if cleaned in ("", "nan", "null", "none"):
            return None
        if cleaned in ("l", "low", "n", "nominal", "h", "high"):
            return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _confidence_fields(
    raw: Any,
) -> tuple[float | None, str | None, list[str]]:
    """Return numeric confidence in [0,1], raw label, and quality flags.

    Numeric percentages (1-100, as used in FIRMS CSVs) are rescaled to [0,1]
    and flagged. Categorical strings (l/n/h) are preserved verbatim and the
    numeric field is left empty rather than inventing a mapping.
    """
    if raw is None:
        return None, None, []
    text = str(raw).strip()
    if not text:
        return None, None, []
    numeric = _optional_float(text)
    if numeric is None:
        return None, text, [f"confidence_category:{text.lower()}"]
    flags: list[str] = []
    value = numeric
    if 1.0 < value <= 100.0:
        value = value / 100.0
        flags.append("confidence_rescaled_from_percent")
    if not 0.0 <= value <= 1.0:
        return None, text, ["confidence_out_of_range"]
    return value, text, flags


def normalise_detection(payload: dict[str, Any], source: str) -> Incident:
    """Validate, geo-filter and normalise one raw detection."""
    try:
        latitude = float(payload["latitude"])
        longitude = float(payload["longitude"])
        observed_at = _parse_time(
            payload.get("observed_at") or payload.get("acquired_at") or payload.get("acq_date")
        )
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError(f"invalid detection coordinates/time: {exc}") from exc

    if not math.isfinite(latitude) or not math.isfinite(longitude):
        raise ValueError("non-finite detection coordinates")
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        raise ValueError("coordinates outside valid geographic range")
    if not _in_sector(latitude, longitude):
        raise ValueError(f"detection outside {settings.sector_name} area of interest")

    raw_confidence = payload.get("detection_confidence")
    if raw_confidence is None:
        raw_confidence = payload.get("confidence")
    confidence, raw_confidence_text, confidence_flags = _confidence_fields(raw_confidence)

    received = datetime.now(timezone.utc)
    rounded_lat = round(latitude, 4)
    rounded_lon = round(longitude, 4)
    stamp = observed_at.strftime("%Y%m%dT%H%M%SZ")
    incident_id = f"{source}-{rounded_lat}-{rounded_lon}-{stamp}"

    quality: list[str] = list(confidence_flags)
    if confidence is None:
        quality.append("source_confidence_missing")
    if observed_at < received - timedelta(days=30):
        quality.append("old_observation")
    if observed_at > received + timedelta(minutes=10):
        quality.append("future_timestamp")
    if source == "FSI" and "raw_text" in payload:
        quality.append("parsed_from_text_alert")

    lifecycle = str(payload.get("lifecycle_status") or "DETECTED").upper()
    if lifecycle not in LIFECYCLE_STATUSES:
        lifecycle = "DETECTED"
    provenance = "OPERATOR_INPUT" if source == "MANUAL" else "OBSERVED"
    history = [
        {
            "from_status": None,
            "to_status": lifecycle,
            "reviewer": "ingestion",
            "note": f"normalised from {source} payload",
            "timestamp": received.isoformat(),
        }
    ]

    return Incident(
        incident_id=incident_id,
        latitude=latitude,
        longitude=longitude,
        observed_at=observed_at,
        source=source,  # type: ignore[arg-type]
        detection_confidence=confidence,
        source_confidence_raw=raw_confidence_text,
        detection_type=str(payload.get("detection_type") or "thermal_anomaly"),
        status=LEGACY_STATUS_FOR_LIFECYCLE.get(lifecycle, "new"),  # type: ignore[arg-type]
        lifecycle_status=lifecycle,  # type: ignore[arg-type]
        provenance=provenance,  # type: ignore[arg-type]
        satellite=str(payload.get("satellite")) if payload.get("satellite") not in (None, "") else None,
        instrument=str(payload.get("instrument")) if payload.get("instrument") not in (None, "") else None,
        brightness_k=_optional_float(payload.get("brightness_k") or payload.get("brightness")),
        frp_mw=_optional_float(payload.get("frp_mw") or payload.get("frp")),
        daynight=str(payload.get("daynight")) if payload.get("daynight") not in (None, "") else None,
        raw_payload=payload or None,
        received_at=received,
        last_updated_at=received,
        quality_flags=quality,
        status_history=history,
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
    """Parse NASA FIRMS CSV/JSON for VIIRS or MODIS.

    Row-level metadata (satellite, instrument, brightness, FRP, daynight) is
    retained so the UI can show provenance instead of only a point.
    """
    stripped = (text or "").strip()
    if not stripped:
        return []
    if stripped.startswith("[") or stripped.startswith("{"):
        data = json.loads(stripped)
        rows = data if isinstance(data, list) else data.get("records", [data]) if isinstance(data, dict) else []
        normalised_rows: list[dict[str, Any]] = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            normalised_rows.append(
                {str(key).strip().lower().replace(" ", "_"): value for key, value in row.items()}
            )
        raw_rows = normalised_rows
    else:
        reader = csv.DictReader(io.StringIO(stripped))
        raw_rows = [
            {
                str(key).strip().lower().replace(" ", "_"): value
                for key, value in row.items()
                if key is not None
            }
            for row in reader
        ]

    records: list[dict[str, Any]] = []
    for normalised in raw_rows:
        lat = normalised.get("latitude") or normalised.get("lat")
        lon = normalised.get("longitude") or normalised.get("lon")
        acquired = (
            normalised.get("acquired_at")
            or normalised.get("acq_datetime")
            or normalised.get("acq_date")
            or normalised.get("observation_time")
        )
        if acquired and normalised.get("acq_time"):
            raw_time = str(normalised["acq_time"]).strip().split(".")[0].zfill(4)
            if len(raw_time) >= 4:
                acquired = f"{str(acquired)[:10]}T{raw_time[:2]}:{raw_time[2:4]}:00+00:00"
        confidence = normalised.get("confidence")
        if confidence is None:
            confidence = normalised.get("detection_confidence")
        records.append(
            {
                "latitude": lat,
                "longitude": lon,
                "observed_at": acquired,
                "detection_confidence": confidence,
                "detection_type": f"{source.lower()}_thermal_anomaly",
                "satellite": normalised.get("satellite"),
                "instrument": normalised.get("instrument"),
                "brightness_k": normalised.get("brightness") or normalised.get("bright_ti4"),
                "brightness_ti5_k": normalised.get("bright_ti5"),
                "frp_mw": normalised.get("frp"),
                "daynight": normalised.get("daynight"),
                "scan": normalised.get("scan"),
                "track": normalised.get("track"),
                "version": normalised.get("version"),
                "filename": filename,
                "source_row": normalised,
            }
        )
    return records


def deduplicate(
    incidents: Iterable[Incident],
    preserve_ids: set[str] | None = None,
) -> list[Incident]:
    """Drop repeat same-source detections within 500 m and 90 minutes.

    Stored records are preserved ahead of newly ingested duplicates so an
    existing review history is never silently discarded.
    """
    preserve = preserve_ids or set()
    ordered = sorted(
        incidents,
        key=lambda item: (item.incident_id not in preserve, item.observed_at),
    )
    kept: list[Incident] = []
    for incident in ordered:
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
                if "duplicate_within_90min_500m" not in incident.quality_flags:
                    existing.quality_flags = [
                        *existing.quality_flags,
                        f"duplicate_dropped:{incident.incident_id}",
                    ]
                break
        if not duplicate:
            kept.append(incident)
    return kept


def cluster_incidents(
    incidents: list[Incident],
    radius_m: float = 1500.0,
    window_hours: float = 3.0,
) -> list[Incident]:
    """Group nearby detections across sources into spatio-temporal clusters.

    Cross-sensor detections (e.g. VIIRS and MODIS over the same fire) are
    clustered together while duplicate suppression remains source-specific.
    """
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
            if abs((first.observed_at - second.observed_at).total_seconds()) > window_hours * 3600:
                continue
            if (
                _haversine_m(
                    first.latitude,
                    first.longitude,
                    second.latitude,
                    second.longitude,
                )
                <= radius_m
            ):
                union(i, j)

    groups: dict[int, list[int]] = {}
    for index in range(len(incidents)):
        groups.setdefault(find(index), []).append(index)
    for members in groups.values():
        for index in members:
            incidents[index].cluster_size = len(members)
        if len(members) < 2:
            incidents[members[0]].cluster_id = None
            continue
        ordered_ids = sorted(incidents[index].incident_id for index in members)
        cluster_id = f"cluster-{ordered_ids[0]}"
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
        preserve_ids = set(existing)
        for item in incoming:
            current = existing.get(item.incident_id)
            if current:
                current.last_updated_at = max(current.last_updated_at, item.last_updated_at)
                # Preserve review history/lifecycle if it moved past DETECTED.
                if current.lifecycle_status == "DETECTED":
                    current.status = item.status
                    current.lifecycle_status = item.lifecycle_status
                for flag in item.quality_flags:
                    if flag not in current.quality_flags:
                        current.quality_flags.append(flag)
            else:
                existing[item.incident_id] = item
        deduped = deduplicate(existing.values(), preserve_ids=preserve_ids)
        incidents = cluster_incidents(deduped)
        return self.replace(incidents)

    def update_lifecycle(
        self,
        incident_id: str,
        new_status: str,
        reviewer: str,
        note: str | None = None,
    ) -> Incident:
        target = str(new_status).upper()
        if target not in LIFECYCLE_STATUSES:
            raise ValueError(f"Unsupported lifecycle status: {new_status}")
        incidents = self.read()
        found: Incident | None = None
        for item in incidents:
            if item.incident_id == incident_id:
                found = item
                break
        if found is None:
            raise KeyError(incident_id)
        current = found.lifecycle_status
        if target == current:
            raise ValueError(f"Incident is already {target}")
        if target not in ALLOWED_TRANSITIONS.get(current, set()):
            raise ValueError(f"Invalid lifecycle transition {current} -> {target}")
        now = datetime.now(timezone.utc)
        found.status_history.append(
            {
                "from_status": current,
                "to_status": target,
                "reviewer": reviewer,
                "note": note,
                "timestamp": now.isoformat(),
            }
        )
        found.lifecycle_status = target  # type: ignore[assignment]
        found.status = LEGACY_STATUS_FOR_LIFECYCLE[target]  # type: ignore[assignment]
        found.last_updated_at = now
        self.replace(incidents)
        return found

    def query(self, query: IncidentQuery) -> tuple[list[Incident], bool]:
        incidents = self.read()
        if query.source:
            incidents = [item for item in incidents if item.source == query.source]
        if query.status:
            incidents = [
                item
                for item in incidents
                if item.status == query.status or item.lifecycle_status == query.status
            ]
        if query.lifecycle_status:
            incidents = [
                item for item in incidents if item.lifecycle_status == query.lifecycle_status
            ]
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
