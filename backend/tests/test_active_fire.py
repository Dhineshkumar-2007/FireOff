from __future__ import annotations

from backend.app.config import settings
from backend.app.services.fire_data_service import (
    IncidentStore,
    deduplicate,
    ingest,
    normalise_detection,
    parse_fsi_text,
)


def test_fsi_text_parse_and_geo_filter():
    parsed = parse_fsi_text(
        "FSI alert Lat 11.6114, Lon 76.4752 and Lat 11.6204 Lon 76.4844"
    )
    assert len(parsed) == 2
    assert normalise_detection(parsed[0], "FSI").source == "FSI"


def test_invalid_coordinates_and_outside_aoi_rejected():
    for payload in (
        {"latitude": 91, "longitude": 76.4752, "observed_at": "2024-01-01T00:00:00Z"},
        {"latitude": 11.6114, "longitude": 80.0, "observed_at": "2024-01-01T00:00:00Z"},
        {"latitude": "abc", "longitude": 76.4752, "observed_at": "2024-01-01T00:00:00Z"},
        # Ooty town itself is outside the active Mudumalai-04 sector.
        {"latitude": 11.4102, "longitude": 76.6950, "observed_at": "2024-01-01T00:00:00Z"},
    ):
        try:
            normalise_detection(payload, "FSI")
        except ValueError:
            pass
        else:
            raise AssertionError(f"Expected rejection for {payload}")


def test_duplicate_detection_deduplicated():
    payload = {
        "latitude": 11.6114,
        "longitude": 76.4752,
        "observed_at": "2024-01-01T00:00:00Z",
        "detection_confidence": 82,
    }
    first = normalise_detection(payload, "VIIRS")
    second = normalise_detection({**payload, "observed_at": "2024-01-01T00:30:00Z"}, "VIIRS")
    assert len(deduplicate([first, second])) == 1


def test_ingest_persists_and_queries(tmp_path, monkeypatch):
    store_path = tmp_path / "incidents.jsonl"
    monkeypatch.setattr(settings, "incident_store", store_path)
    text = "latitude,longitude,acq_date,acq_time,confidence\n11.6114,76.4752,2024-01-01,1200,83\n"
    stored = ingest("VIIRS", text)
    assert len(stored) == 1
    assert stored[0].source == "VIIRS"
    assert len(IncidentStore(store_path).read()) == 1
