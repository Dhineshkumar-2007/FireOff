"""Active-fire observation API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from ..schemas.incident import Incident, IncidentListResponse, IncidentQuery, IngestRequest
from ..services.fire_data_service import IncidentStore, ingest

router = APIRouter(prefix="/api/incidents", tags=["incidents"])


@router.get("", response_model=IncidentListResponse)
def incidents(
    source: str | None = Query(default=None),
    status: str | None = Query(default=None),
    from_time: str | None = Query(default=None),
    to_time: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=1000),
) -> IncidentListResponse:
    from datetime import datetime

    def parse(value: str | None):
        if not value:
            return None
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid timestamp: {value}") from exc
        return parsed

    query = IncidentQuery(
        source=source,  # type: ignore[arg-type]
        status=status,  # type: ignore[arg-type]
        from_time=parse(from_time),
        to_time=parse(to_time),
        limit=limit,
    )
    items, stale = IncidentStore().query(query)
    return IncidentListResponse(
        incidents=items,
        count=len(items),
        stale=stale,
        last_sync_at=max((item.received_at for item in items), default=None),
    )


@router.post("/ingest", response_model=list[Incident])
def ingest_observations(request: IngestRequest) -> list[Incident]:
    try:
        return ingest(request.source, request.text, request.filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
