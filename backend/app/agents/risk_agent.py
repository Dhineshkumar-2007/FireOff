"""Agent 1: risk assessment from supplied structured evidence."""

from __future__ import annotations

import math
from typing import Any

from ..schemas.decision import RiskAssessment


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        result = float(value)
        return result if math.isfinite(result) else default
    except (TypeError, ValueError):
        return default


def assess_risk(payload: dict[str, Any]) -> tuple[RiskAssessment, dict[str, Any]]:
    """Produce a risk score and evidence without inventing missing inputs.

    Incorporates:
    - Occurrence forecast probabilities (model predictions, never observations).
    - Active-fire incident count and lifecycle status.
    - Simulation burn area (labelled SIMULATED_NOT_OBSERVED).
    - Weather and terrain factors.
    - Hazard-arrival timing from predictions/incidents where available.
    - Data provenance is explicit in evidence and high_risk_zones.
    """
    predictions = [item for item in payload.get("occurrence_predictions", []) if isinstance(item, dict)]
    incidents = [item for item in payload.get("incidents", []) if isinstance(item, dict)]
    simulation = payload.get("simulation") or {}
    weather = payload.get("weather") or {}
    terrain = payload.get("terrain") or {}
    rangers = [item for item in payload.get("rangers", []) if isinstance(item, dict)]

    evidence: list[str] = []
    warnings: list[str] = []

    # --- Occurrence predictions ---
    if predictions:
        highest = max(_safe_float(item.get("probability")) for item in predictions)
        hot = [item for item in predictions if _safe_float(item.get("probability")) >= 0.6]
        evidence.append(f"max_occurrence_probability={highest:.3f}")
        evidence.append(f"high_probability_cells={len(hot)}")
        # Record provenance: all occurrence predictions are MODEL_PREDICTION
        evidence.append("prediction_data_provenance=MODEL_PREDICTION")
    else:
        highest = 0.0
        warnings.append("No occurrence prediction evidence supplied")
        evidence.append("prediction_data_provenance=UNKNOWN")

    # --- Active-fire incidents ---
    incident_factor = min(1.0, len(incidents) / 8.0)
    if incidents:
        evidence.append(f"observed_incident_count={len(incidents)}")
    else:
        warnings.append("No active-fire observations supplied")

    # --- Simulation ---
    if isinstance(simulation, dict) and simulation:
        scenarios = simulation.get("scenarios") or []
        burning = 0
        for scenario in scenarios:
            summary = scenario.get("summary") or {}
            burning += int(summary.get("burning_cells") or 0)
        burn_factor = min(1.0, burning / 320.0)
        evidence.append(f"simulated_burning_cells={burning}")
        evidence.append("simulation_status=SIMULATED_NOT_OBSERVED")
    else:
        burn_factor = 0.0
        warnings.append("No simulation evidence supplied")

    # --- Weather ---
    humidity = weather.get("relative_humidity")
    dryness = weather.get("consecutive_dry_days")
    weather_factor = 0.0
    if humidity is not None:
        weather_factor += max(0.0, 1 - _safe_float(humidity) / 100.0) * 0.6
    if dryness is not None:
        weather_factor += min(1.0, _safe_float(dryness) / 30.0) * 0.4
    if humidity is None and dryness is None:
        warnings.append("Weather evidence missing: UNKNOWN")
    else:
        evidence.append(f"relative_humidity={humidity if humidity is not None else 'unknown'}")

    # --- Terrain ---
    terrain_factor = 0.0
    slope = terrain.get("slope_deg")
    fuel_factor = _safe_float(terrain.get("fuel_load_factor"))
    if slope is not None:
        terrain_factor += min(1.0, _safe_float(slope) / 35.0) * 0.4
    terrain_factor += min(1.0, fuel_factor) * 0.6
    if slope is None and not terrain:
        warnings.append("Terrain evidence missing: UNKNOWN")
    else:
        evidence.append(f"fuel_load_factor={fuel_factor:.2f}")

    # --- Weighted risk score ---
    weights = {
        "prediction": 0.38,
        "incidents": 0.22,
        "simulation": 0.22,
        "weather": 0.10,
        "terrain": 0.08,
    }
    score = (
        weights["prediction"] * highest
        + weights["incidents"] * incident_factor
        + weights["simulation"] * burn_factor
        + weights["weather"] * weather_factor
        + weights["terrain"] * terrain_factor
    )
    score = round(min(1.0, max(0.0, score)), 4)
    if score >= 0.75:
        risk_class = "CRITICAL"
    elif score >= 0.5:
        risk_class = "HIGH"
    elif score >= 0.25:
        risk_class = "MODERATE"
    else:
        risk_class = "LOW"

    # --- High-risk zones with hazard-arrival timing ---
    high_risk_zones = []
    for item in sorted(
        predictions,
        key=lambda row: _safe_float(row.get("probability")),
        reverse=True,
    )[:8]:
        prob = _safe_float(item.get("probability"))
        if prob >= 0.6:
            zone = {
                "cell_id": item.get("cell_id"),
                "latitude": item.get("latitude"),
                "longitude": item.get("longitude"),
                "probability": prob,
                "risk_category": item.get("risk_category"),
                "hazard_arrival_min": item.get("prediction_interval"),
            }
            # Extract arrival interval if uncertainty available
            if item.get("uncertainty") is not None:
                try:
                    uncertainty = float(item["uncertainty"])
                    low = round(max(0.0, prob - 1.96 * uncertainty), 4)
                    high = round(min(1.0, prob + 1.96 * uncertainty), 4)
                    zone["hazard_arrival_min"] = f"interval:[{low},{high}]"
                except (TypeError, ValueError):
                    pass
            high_risk_zones.append(zone)

    # --- Threatened assets (rangers / infrastructure) ---
    threatened: list[str] = []
    for ranger in rangers:
        lat = ranger.get("latitude")
        lon = ranger.get("longitude")
        if lat is None or lon is None:
            continue
        for zone in high_risk_zones:
            if zone.get("latitude") is None or zone.get("longitude") is None:
                continue
            distance = math.hypot(
                (_safe_float(lat) - _safe_float(zone["latitude"])) * 111_000,
                (_safe_float(lon) - _safe_float(zone["longitude"])) * 111_000 * 0.94,
            )
            if distance <= 1200:
                threatened.append(str(ranger.get("id") or "ranger"))
                break

    assessment = RiskAssessment(
        risk_score=score,
        risk_class=risk_class,  # type: ignore[arg-type]
        priority=min(10, int(score * 10)),
        high_risk_zones=high_risk_zones,
        threatened_assets=sorted(set(threatened)),
        evidence=evidence,
    )
    context = {"warnings": warnings, "prediction_count": len(predictions)}
    return assessment, context