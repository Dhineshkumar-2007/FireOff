"""Optional background ingestion scheduler.

Disabled by default. Enable with ``FIREOFF_LIVE_INGESTION=1``; sources without
credentials still report NOT_CONFIGURED and never receive synthetic data.
"""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any

from ..config import settings
from ..logging_config import logger
from .fire_adapters import run_ingestion_cycle


class IngestionScheduler:
    def __init__(self, interval_minutes: float | None = None) -> None:
        self.interval_minutes = float(
            interval_minutes if interval_minutes is not None else settings.ingestion_interval_min
        )
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.last_run_at: datetime | None = None
        self.last_error: str | None = None
        self.run_count = 0

    @property
    def running(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def start(self) -> bool:
        if not settings.live_ingestion_enabled:
            return False
        if self.running:
            return True
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop,
            name="fireoff-ingestion-scheduler",
            daemon=True,
        )
        self._thread.start()
        logger.info("Live ingestion scheduler started (%.1f min interval)", self.interval_minutes)
        return True

    def stop(self) -> None:
        self._stop.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        self._thread = None

    def _loop(self) -> None:
        interval_seconds = max(30.0, self.interval_minutes * 60.0)
        while not self._stop.wait(0.0 if self.run_count == 0 else interval_seconds):
            try:
                run_ingestion_cycle()
                self.last_run_at = datetime.now(timezone.utc)
                self.last_error = None
                self.run_count += 1
            except Exception as exc:  # pragma: no cover - defensive background guard
                self.last_error = str(exc)
                logger.exception("Ingestion scheduler cycle failed")
                # Avoid a tight retry loop on persistent failures.
                if self._stop.wait(min(60.0, interval_seconds)):
                    break

    def status(self) -> dict[str, Any]:
        return {
            "enabled": settings.live_ingestion_enabled,
            "running": self.running,
            "interval_minutes": self.interval_minutes,
            "last_run_at": self.last_run_at,
            "last_error": self.last_error,
            "run_count": self.run_count,
        }


scheduler = IngestionScheduler()
