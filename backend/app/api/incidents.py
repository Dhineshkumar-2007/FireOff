"""Active-fire observation API."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query

from ..config import settings
from ..schemas.incident import (
    Incident,
    IncidentListResponse,
    IncidentQuery,
    IngestionStatusResponse,
    IngestRequest,
    LifecycleUpdateRequest,
    RefreshResponse,
)
from ..services.fire_adapters import (
    IngestionStatusStore,
    run_ingestion_cycle,
    source_statuses,
)
from ..services.fire_data_service import IncidentStore, ingest

router = APIRouter(prefix="/api/incidents", tags=["incidents"])


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid timestamp: {value}") from exc


@router.get("", response_model=IncidentListResponse)
def incidents(
    source: str | None = Query(default=None),
    status: str | None = Query(default=None),
    lifecycle_status: str | None = Query(default=None),
    from_time: str | None = Query(default=None),
    to_time: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=1000),
) -> IncidentListResponse:
    query = IncidentQuery(
        source=source,  # type: ignore[arg-type]
        status=status,
        lifecycle_status=lifecycle_status.upper() if lifecycle_status else None,  # type: ignore[arg-type]
        from_time=_parse_time(from_time),
        to_time=_parse_time(to_time),
        limit=limit,
    )
    items, stale = IncidentStore().query(query)
    lifecycle_counts: dict[str, int] = {}
    for item in items:
        lifecycle_counts[item.lifecycle_status] = lifecycle_counts.get(item.lifecycle_status, 0) + 1
    return IncidentListResponse(
        incidents=items,
        count=len(items),
        stale=stale,
        last_sync_at=max((item.received_at for item in items), default=None),
        lifecycle_counts=lifecycle_counts,
    )


@router.post("/ingest", response_model=list[Incident])
def ingest_observations(request: IngestRequest) -> list[Incident]:
    try:
        return ingest(request.source, request.text, request.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/status", response_model=IngestionStatusResponse)
def ingestion_status() -> IngestionStatusResponse:
    return IngestionStatusResponse(
        live_ingestion_enabled=settings.live_ingestion_enabled,
        interval_minutes=settings.ingestion_interval_min,
        sources=source_statuses(),
        checked_at=datetime.now(timezone.utc),
    )


@router.post("/refresh", response_model=RefreshResponse)
def refresh_observations() -> RefreshResponse:
    try:
        result = run_ingestion_cycle(status_store=IngestionStatusStore())
        return RefreshResponse(
            checked_at=result["checked_at"],
            results=result["results"],
            ingested_total=result["ingested_total"],
            configuration_required=result["configuration_required"],
            errors=result["errors"],
        )
    except ValueError as exc:  # pragma: no cover - defensive
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/{incident_id}/lifecycle", response_model=Incident)
def update_lifecycle(incident_id: str, request: LifecycleUpdateRequest) -> Incident:
    try:
        return IncidentStore().update_lifecycle(
            incident_id,
            request.lifecycle_status,
            request.reviewer,
            request.note,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Incident not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
