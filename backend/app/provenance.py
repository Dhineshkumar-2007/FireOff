"""Canonical provenance vocabulary shared by API responses and docs.

Every non-trivial response in FireOff must be attributable to one of these
categories.  Clients should never collapse ``MODEL_PREDICTION``,
``SIMULATION`` or ``SYNTHETIC_DEMO`` into ``OBSERVED``.
"""

from __future__ import annotations

from typing import Literal

DataProvenance = Literal[
    "OBSERVED",
    "EXTERNAL_API",
    "HISTORICAL",
    "OPERATOR_INPUT",
    "MODEL_PREDICTION",
    "SIMULATION",
    "SYNTHETIC_DEMO",
    "CACHED",
    "UNKNOWN",
]

PROVENANCE_VALUES: tuple[str, ...] = (
    "OBSERVED",
    "EXTERNAL_API",
    "HISTORICAL",
    "OPERATOR_INPUT",
    "MODEL_PREDICTION",
    "SIMULATION",
    "SYNTHETIC_DEMO",
    "CACHED",
    "UNKNOWN",
)

PROVENANCE_DESCRIPTIONS: dict[str, str] = {
    "OBSERVED": "Source-supplied observation of a physical event (e.g. FSI report, VIIRS/MODIS detection).",
    "EXTERNAL_API": "Fetched from an external service at request time (contains no implied ground truth).",
    "HISTORICAL": "Stored historical record used for training or baseline reporting.",
    "OPERATOR_INPUT": "Entered or uploaded by a human operator; not independently verified.",
    "MODEL_PREDICTION": "Statistical or ML model output, never an observation.",
    "SIMULATION": "Deterministic digital-twin or simplified physical simulation output.",
    "SYNTHETIC_DEMO": "Programmatically generated demonstration data/model; never evidence of real accuracy.",
    "CACHED": "Previously saved response replayed offline; may be stale.",
    "UNKNOWN": "Provenance not established; treat as unverified.",
}


def normalise_provenance(value: Any) -> str:
    text = str(value or "").strip().upper()
    return text if text in PROVENANCE_VALUES else "UNKNOWN"


def provenance_block(value: str, *, note: str | None = None) -> dict[str, Any]:
    """Return a small machine-readable provenance envelope."""
    label = normalise_provenance(value)
    payload: dict[str, Any] = {
        "provenance": label,
        "description": PROVENANCE_DESCRIPTIONS[label],
    }
    if note:
        payload["note"] = note
    return payload
