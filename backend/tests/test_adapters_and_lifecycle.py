from __future__ import annotations

import threading

from fastapi.testclient import TestClient

from backend.app.config import settings
from backend.app.main import app
from backend.app.schemas.incident import IncidentQuery
from backend.app.services import fire_adapters
from backend.app.services.fire_adapters import (
    AdapterHTTPError,
    FsiAdapter,
    FirmsAdapter,
    IngestionStatusStore,
    _http_get_text,
    build_adapters,
    ingest_live_source,
    run_ingestion_cycle,
    source_statuses,
)
from backend.app.services.fire_data_service import (
    IncidentStore,
    normalise_detection,
    parse_firms_payload,
)
from backend.app.services.ingestion_scheduler import IngestionScheduler

client = TestClient(app)


def test_sources_without_credentials_report_not_configured(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "firms_map_key", "")
    monkeypatch.setattr(settings, "fsi_feed_url", "")
    adapters = build_adapters()
    status_store = IngestionStatusStore(tmp_path / "status.json")
    statuses = source_statuses(adapters=adapters, status_store=status_store)
    assert [item.source for item in statuses] == ["VIIRS", "MODIS", "FSI"]
    assert all(item.state == "NOT_CONFIGURED" for item in statuses)
    assert all(item.configured is False for item in statuses)
    assert all(item.provenance == "UNKNOWN" for item in statuses)

    store = IncidentStore(tmp_path / "incidents.jsonl")
    cycle = run_ingestion_cycle(adapters=adapters, store=store, status_store=status_store)
    assert cycle["ingested_total"] == 0
    assert set(cycle["configuration_required"]) == {"VIIRS", "MODIS", "FSI"}
    assert store.read() == []

    api_status = client.get("/api/incidents/status")
    assert api_status.status_code == 200
    body = api_status.json()
    assert {item["source"] for item in body["sources"]} == {"VIIRS", "MODIS", "FSI"}
    refresh = client.post("/api/incidents/refresh")
    assert refresh.status_code == 200
    assert refresh.json()["ingested_total"] == 0
    assert "no synthetic" in body["note"].lower()


def test_firms_parsing_preserves_provenance_and_confidence_handling():
    csv_text = (
        "latitude,longitude,acq_date,acq_time,satellite,instrument,confidence,"
        "version,bright_ti4,frp,daynight,scan,track\n"
        "11.6114,76.4752,2024-03-01,1200,N20,VIIRS,83,2.0NRT,340.2,12.5,D,0.5,0.6\n"
        "11.6124,76.4762,2024-03-01,1205,N20,VIIRS,l,2.0NRT,330.1,6.2,N,0.5,0.6\n"
    )
    rows = parse_firms_payload("VIIRS", csv_text, filename="VIIRS_SNPP_NRT")
    assert len(rows) == 2
    first = normalise_detection(rows[0], "VIIRS")
    assert first.provenance == "OBSERVED"
    assert first.lifecycle_status == "DETECTED"
    assert first.detection_confidence == 0.83
    assert first.source_confidence_raw == "83"
    assert "confidence_rescaled_from_percent" in first.quality_flags
    assert first.satellite == "N20"
    assert first.brightness_k == 340.2
    assert first.frp_mw == 12.5
    assert first.daynight == "D"
    assert first.raw_payload and first.raw_payload.get("scan") == "0.5"
    assert first.observed_at.hour == 12 and first.observed_at.tzinfo is not None

    second = normalise_detection(rows[1], "VIIRS")
    assert second.detection_confidence is None
    assert second.source_confidence_raw == "l"
    assert "confidence_category:l" in second.quality_flags
    assert any("source_confidence_missing" == flag for flag in second.quality_flags)


def test_cross_sensor_clustering_and_same_source_deduplication(tmp_path):
    store = IncidentStore(tmp_path / "incidents.jsonl")
    viira = normalise_detection(
        {
            "latitude": 11.6114,
            "longitude": 76.4752,
            "observed_at": "2024-01-01T00:00:00Z",
            "detection_confidence": 80,
        },
        "VIIRS",
    )
    modis = normalise_detection(
        {
            "latitude": 11.6116,
            "longitude": 76.4754,
            "observed_at": "2024-01-01T00:05:00Z",
            "detection_confidence": 70,
        },
        "MODIS",
    )
    store.merge([viira, modis])
    stored = store.read()
    assert len(stored) == 2
    assert stored[0].cluster_id is not None
    assert stored[0].cluster_id == stored[1].cluster_id
    assert all(item.cluster_size == 2 for item in stored)
    preserved_id = stored[0].incident_id

    duplicate_viirs = normalise_detection(
        {
            "latitude": 11.6114,
            "longitude": 76.4752,
            "observed_at": "2024-01-01T00:30:00Z",
            "detection_confidence": 85,
        },
        "VIIRS",
    )
    store.merge([duplicate_viirs])
    after = store.read()
    assert len(after) == 2  # same-source duplicate dropped, MODIS retained
    assert preserved_id in {item.incident_id for item in after}


def test_lifecycle_transitions_are_audited_and_enforced(tmp_path):
    store = IncidentStore(tmp_path / "incidents.jsonl")
    incident = normalise_detection(
        {
            "latitude": 11.6114,
            "longitude": 76.4752,
            "observed_at": "2024-01-01T00:00:00Z",
            "detection_confidence": 80,
        },
        "VIIRS",
    )
    store.merge([incident])
    incident_id = store.read()[0].incident_id

    reviewed = store.update_lifecycle(incident_id, "UNDER_REVIEW", "reviewer-a", "checking")
    assert reviewed.lifecycle_status == "UNDER_REVIEW"
    assert reviewed.status == "new"
    verified = store.update_lifecycle(incident_id, "VERIFIED", "reviewer-b")
    assert verified.lifecycle_status == "VERIFIED"
    active = store.update_lifecycle(incident_id, "ACTIVE", "reviewer-b")
    assert active.status == "tracked"
    contained = store.update_lifecycle(incident_id, "CONTAINED", "reviewer-c", "contained")
    assert contained.status == "contained"
    closed = store.update_lifecycle(incident_id, "CLOSED", "reviewer-d", "done")
    assert closed.status == "closed"
    assert len(closed.status_history) == 6
    assert closed.status_history[-1]["from_status"] == "CONTAINED"
    assert closed.status_history[-1]["to_status"] == "CLOSED"
    assert closed.status_history[-1]["reviewer"] == "reviewer-d"

    try:
        store.update_lifecycle(incident_id, "ACTIVE", "reviewer-e")
    except ValueError as exc:
        assert "Invalid lifecycle transition" in str(exc)
    else:
        raise AssertionError("CLOSED -> ACTIVE must be rejected")

    unconfirmed = normalise_detection(
        {
            "latitude": 11.6134,
            "longitude": 76.4772,
            "observed_at": "2024-01-01T01:00:00Z",
        },
        "FSI",
    )
    store.merge([unconfirmed])
    uid = unconfirmed.incident_id
    updated = store.update_lifecycle(uid, "UNCONFIRMED", "reviewer-a", "low confidence")
    assert updated.lifecycle_status == "UNCONFIRMED"
    items, _ = store.query(IncidentQuery(lifecycle_status="UNCONFIRMED"))
    assert [item.incident_id for item in items] == [uid]


def test_live_adapter_success_failure_retries_and_freshness(tmp_path, monkeypatch):
    store = IncidentStore(tmp_path / "incidents.jsonl")
    status_store = IngestionStatusStore(tmp_path / "status.json")

    class GoodAdapter:
        configured = True

        def fetch_detections(self):
            return [
                {
                    "latitude": 11.6114,
                    "longitude": 76.4752,
                    "observed_at": "2024-04-01T10:00:00Z",
                    "detection_confidence": 0.9,
                }
            ]

    class FailingAdapter:
        configured = True

        def fetch_detections(self):
            raise RuntimeError("remote failure with SECRETKEY")

    monkeypatch.setattr(settings, "firms_map_key", "SECRETKEY")
    result = ingest_live_source(
        "VIIRS", adapter=GoodAdapter(), store=store, status_store=status_store
    )
    assert result["state"] == "OK"
    assert result["ingested"] == 1
    assert len(store.read()) == 1

    statuses = source_statuses(
        adapters={
            "VIIRS": GoodAdapter(),
            "MODIS": type("Off", (), {"configured": False})(),
            "FSI": type("Off", (), {"configured": False})(),
        },
        status_store=status_store,
    )
    by_source = {item.source: item for item in statuses}
    assert by_source["VIIRS"].state == "OK"
    assert by_source["VIIRS"].provenance == "EXTERNAL_API"
    assert by_source["VIIRS"].last_success_at is not None
    assert by_source["MODIS"].state == "NOT_CONFIGURED"

    failed = ingest_live_source(
        "MODIS", adapter=FailingAdapter(), store=store, status_store=status_store
    )
    assert failed["state"] == "ERROR"
    assert "SECRETKEY" not in failed["error"]
    assert "***" in failed["error"]
    failed_again = ingest_live_source(
        "MODIS", adapter=FailingAdapter(), store=store, status_store=status_store
    )
    assert failed_again["state"] == "ERROR"
    assert status_store.read()["MODIS"]["consecutive_failures"] == 2
    statuses_after = {
        item.source: item
        for item in source_statuses(
            adapters={
                "VIIRS": GoodAdapter(),
                "MODIS": FailingAdapter(),
                "FSI": type("Off", (), {"configured": False})(),
            },
            status_store=status_store,
        )
    }
    assert statuses_after["MODIS"].state == "ERROR"
    assert statuses_after["MODIS"].consecutive_failures == 2
    assert statuses_after["MODIS"].last_error and "SECRETKEY" not in statuses_after["MODIS"].last_error

    calls = {"count": 0}

    class Response:
        status_code = 200
        text = "ok"

    def flaky_get(url, **kwargs):
        calls["count"] += 1
        if calls["count"] < 3:
            raise RuntimeError(f"temporary failure for {url}")
        return Response()

    monkeypatch.setattr(fire_adapters.httpx, "get", flaky_get)
    monkeypatch.setattr(fire_adapters.time, "sleep", lambda _seconds: None)
    assert _http_get_text("https://example.test/SECRETKEY", max_retries=2) == "ok"
    assert calls["count"] == 3

    def broken_get(url, **kwargs):
        raise RuntimeError(f"failed {url}")

    monkeypatch.setattr(fire_adapters.httpx, "get", broken_get)
    try:
        _http_get_text("https://example.test/SECRETKEY", max_retries=0)
    except AdapterHTTPError as exc:
        assert "SECRETKEY" not in str(exc)
        assert "***" in str(exc)
    else:
        raise AssertionError("Expected AdapterHTTPError after failure")


def test_firms_adapter_builds_url_and_fetches(tmp_path):
    requested: list[str] = []
    csv_text = (
        "latitude,longitude,acq_date,acq_time,satellite,confidence,frp\n"
        "11.6114,76.4752,2024-03-01,1200,N20,80,9.5\n"
    )

    def fake_get(url, **kwargs):
        requested.append(url)
        return csv_text

    adapter = FirmsAdapter(
        "VIIRS", map_key="MAPKEY", products=["VIIRS_SNPP_NRT"], http_get=fake_get
    )
    assert adapter.configured is True
    detections = adapter.fetch_detections()
    assert len(requested) == 1
    assert "MAPKEY" in requested[0]
    assert "VIIRS_SNPP_NRT" in requested[0]
    assert "76.4564,11.601,76.4931,11.637" in requested[0]
    assert detections[0]["frp_mw"] == "9.5"
    assert detections[0]["satellite"] == "N20"

    fsi = FsiAdapter(url="", http_get=fake_get)
    assert fsi.configured is False
    try:
        fsi.fetch_detections()
    except Exception as exc:
        assert "NOT_CONFIGURED" in type(exc).__name__ or "requires" in str(exc)
    else:
        raise AssertionError("Unconfigured FSI adapter must not fetch")


def test_scheduler_disabled_by_default_and_runs_when_enabled(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "live_ingestion_enabled", False)
    disabled = IngestionScheduler(interval_minutes=1)
    assert disabled.start() is False
    assert disabled.status()["running"] is False

    fired = threading.Event()

    def fake_cycle():
        fired.set()
        return {"ingested_total": 0}

    monkeypatch.setattr(settings, "live_ingestion_enabled", True)
    monkeypatch.setattr("backend.app.services.ingestion_scheduler.run_ingestion_cycle", fake_cycle)
    enabled = IngestionScheduler(interval_minutes=1)
    try:
        assert enabled.start() is True
        assert fired.wait(timeout=3.0)
    finally:
        enabled.stop()
    assert enabled.run_count >= 1
    assert enabled.status()["running"] is False


def test_incident_ingest_and_lifecycle_api(tmp_path):
    csv_text = (
        "latitude,longitude,acq_date,acq_time,confidence\n"
        "11.6114,76.4752,2024-01-01,1200,83\n"
    )
    response = client.post(
        "/api/incidents/ingest",
        json={"source": "VIIRS", "text": csv_text, "filename": "test.csv"},
    )
    assert response.status_code == 200
    incident = response.json()[0]
    assert incident["lifecycle_status"] == "DETECTED"
    assert incident["provenance"] == "OBSERVED"
    assert incident["detection_confidence"] == 0.83
    incident_id = incident["incident_id"]

    review = client.post(
        f"/api/incidents/{incident_id}/lifecycle",
        json={"lifecycle_status": "UNDER_REVIEW", "reviewer": "officer-1", "note": "screening"},
    )
    assert review.status_code == 200
    assert review.json()["lifecycle_status"] == "UNDER_REVIEW"
    invalid = client.post(
        f"/api/incidents/{incident_id}/lifecycle",
        json={"lifecycle_status": "ACTIVE", "reviewer": "officer-1"},
    )
    assert invalid.status_code == 400
    listed = client.get("/api/incidents")
    assert listed.status_code == 200
    assert listed.json()["count"] == 1
    assert listed.json()["lifecycle_counts"]["UNDER_REVIEW"] == 1
