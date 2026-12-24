"""Health endpoint."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter

router = APIRouter(tags=["health"])


@router.get("/api/health")
def health() -> dict[str, object]:
    return {
        "status": "ok",
        "service": "FireOff wildfire intelligence backend",
        "timestamp": datetime.now(timezone.utc),
        "runtime_dependencies": ["local-model", "local-simulation", "deterministic-agents"],
        "external_api_required": False,
    }
