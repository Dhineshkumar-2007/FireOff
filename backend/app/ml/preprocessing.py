"""CSV and feature-record preprocessing for wildfire occurrence modelling."""

from __future__ import annotations

from datetime import datetime
from typing import Any

import numpy as np
import pandas as pd

from ..config import settings

FEATURE_COLUMNS: list[str] = [
    "temperature_c",
    "relative_humidity",
    "wind_speed_kmh",
    "wind_direction_sin",
    "wind_direction_cos",
    "rainfall_mm",
    "consecutive_dry_days",
    "elevation_m",
    "slope_deg",
    "aspect_sin",
    "aspect_cos",
    "land_cover_code",
    "vegetation_index",
    "vegetation_dryness",
    "previous_fire",
    "historical_fire_density",
    "seasonal_fire_frequency",
    "distance_to_historical_incident_m",
    "prediction_horizon_days",
]

LAND_COVER_CODES = {
    "eucalyptus": 0,
    "grassland": 1,
    "shola": 2,
    "water": 3,
    "safe_exit": 4,
    "agriculture": 5,
    "urban": 6,
    "other": 7,
}

DEFAULT_VALUES: dict[str, float] = {
    "temperature_c": 24.0,
    "relative_humidity": 60.0,
    "wind_speed_kmh": 8.0,
    "rainfall_mm": 0.0,
    "consecutive_dry_days": 0.0,
    "elevation_m": 1030.0,
    "slope_deg": 10.0,
    "vegetation_index": 0.4,
    "vegetation_dryness": 0.5,
    "previous_fire": 0.0,
    "historical_fire_density": 0.0,
    "seasonal_fire_frequency": 0.0,
    "distance_to_historical_incident_m": 5000.0,
    "prediction_horizon_days": 7.0,
}


def _normalise_columns(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df.columns = [
        str(column).strip().lower().replace(" ", "_").replace("-", "_") for column in df.columns
    ]
    return df


def _degrees_to_radians(value: pd.Series) -> pd.Series:
    return np.deg2rad(pd.to_numeric(value, errors="coerce").fillna(0.0))


def prepare_dataframe(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.Series | None, dict[str, Any]]:
    """Clean, validate and feature-engineer a historical CSV.

    Returns feature matrix, optional target and metadata describing imputations.
    Missing numeric values are median-imputed from the supplied data. Missing
    categorical land cover maps to `other`. No values are fabricated as
    observations; all imputations are reported.
    """
    df = _normalise_columns(df)
    metadata: dict[str, Any] = {"rows_in": len(df), "imputed_columns": [], "dropped_rows": 0}

    for column in ("latitude", "longitude"):
        if column not in df.columns:
            raise ValueError(f"Missing required column: {column}")
        df[column] = pd.to_numeric(df[column], errors="coerce")

    valid_geo = (
        df["latitude"].between(11.0, 13.0)
        & df["longitude"].between(75.0, 78.0)
        & df["latitude"].notna()
        & df["longitude"].notna()
    )
    dropped = int((~valid_geo).sum())
    if dropped:
        df = df[valid_geo].copy()
    metadata["dropped_rows"] = dropped

    if "observed_at" in df.columns or "timestamp" in df.columns or "date" in df.columns:
        time_col = next(
            column for column in ("observed_at", "timestamp", "date") if column in df.columns
        )
        df["observation_time"] = pd.to_datetime(df[time_col], errors="coerce", utc=True)
        df = df.sort_values("observation_time").reset_index(drop=True)
        metadata["chronological_order"] = True
    else:
        df["observation_time"] = pd.NaT
        metadata["chronological_order"] = False

    # Numeric feature normalisation and median imputation.
    for column in FEATURE_COLUMNS:
        if column.endswith("_sin") or column.endswith("_cos") or column == "land_cover_code":
            continue
        alias = {
            "wind_speed_kmh": "wind_speed",
            "wind_direction_deg": "wind_direction",
            "relative_humidity": "humidity",
            "aspect_deg": "aspect",
        }.get(column, column)
        source = column if column in df.columns else alias
        if source in df.columns:
            values = pd.to_numeric(df[source], errors="coerce")
        else:
            values = pd.Series(np.nan, index=df.index)
        median = float(values.median()) if values.notna().any() else DEFAULT_VALUES.get(column, 0.0)
        missing = int(values.isna().sum())
        if missing:
            metadata["imputed_columns"].append({column: missing})
        df[column] = values.fillna(median)

    df["wind_direction_sin"] = np.sin(_degrees_to_radians(df.get("wind_direction_deg", pd.Series(0, index=df.index))))
    df["wind_direction_cos"] = np.cos(_degrees_to_radians(df.get("wind_direction_deg", pd.Series(0, index=df.index))))
    df["aspect_sin"] = np.sin(_degrees_to_radians(df.get("aspect_deg", pd.Series(0, index=df.index))))
    df["aspect_cos"] = np.cos(_degrees_to_radians(df.get("aspect_deg", pd.Series(0, index=df.index))))

    land_cover = (
        df.get("land_cover", pd.Series("other", index=df.index))
        .astype(str)
        .str.strip()
        .str.lower()
    )
    df["land_cover_code"] = land_cover.map(LAND_COVER_CODES).fillna(LAND_COVER_CODES["other"])

    # Stable spatial cell IDs for leakage-aware splitting. Uses the same
    # canonical Mudumalai-04 sector mapping as the frontend.
    bbox = settings.sector_bbox
    grid_size = float(settings.grid_size)
    lat_span = bbox["max_lat"] - bbox["min_lat"]
    lon_span = bbox["max_lon"] - bbox["min_lon"]
    lat_cell = np.floor((bbox["max_lat"] - df["latitude"]) / lat_span * grid_size).clip(
        0, grid_size - 1
    ).astype(int)
    lon_cell = np.floor((df["longitude"] - bbox["min_lon"]) / lon_span * grid_size).clip(
        0, grid_size - 1
    ).astype(int)
    df["cell_id"] = [f"{lat}:{lon}" for lat, lon in zip(lat_cell, lon_cell)]

    target = None
    for candidate in ("fire_occurred", "occurred", "fire", "target"):
        if candidate in df.columns:
            target = pd.to_numeric(df[candidate], errors="coerce").fillna(0).astype(int)
            break

    metadata["rows_out"] = len(df)
    metadata["positive_rate"] = float(target.mean()) if target is not None else None
    prepared = df[FEATURE_COLUMNS + ["cell_id", "observation_time"]].copy()
    prepared[FEATURE_COLUMNS] = prepared[FEATURE_COLUMNS].astype(float)
    return prepared, target, metadata


def feature_record_to_row(record: dict[str, Any]) -> dict[str, Any]:
    """Map an API FeatureRecord to the training feature dictionary."""
    horizon = record.get("prediction_horizon_days", 7)
    wind = record.get("wind_direction_deg", 0) or 0
    aspect = record.get("aspect_deg", 0) or 0
    land_cover = str(record.get("land_cover") or "other").strip().lower()
    return {
        "temperature_c": record.get("temperature_c", DEFAULT_VALUES["temperature_c"]),
        "relative_humidity": record.get("relative_humidity", DEFAULT_VALUES["relative_humidity"]),
        "wind_speed_kmh": record.get("wind_speed_kmh", DEFAULT_VALUES["wind_speed_kmh"]),
        "wind_direction_sin": float(np.sin(np.deg2rad(wind))),
        "wind_direction_cos": float(np.cos(np.deg2rad(wind))),
        "rainfall_mm": record.get("rainfall_mm", DEFAULT_VALUES["rainfall_mm"]),
        "consecutive_dry_days": record.get(
            "consecutive_dry_days", DEFAULT_VALUES["consecutive_dry_days"]
        ),
        "elevation_m": record.get("elevation_m", DEFAULT_VALUES["elevation_m"]),
        "slope_deg": record.get("slope_deg", DEFAULT_VALUES["slope_deg"]),
        "aspect_sin": float(np.sin(np.deg2rad(aspect))),
        "aspect_cos": float(np.cos(np.deg2rad(aspect))),
        "land_cover_code": LAND_COVER_CODES.get(land_cover, LAND_COVER_CODES["other"]),
        "vegetation_index": record.get(
            "vegetation_index", DEFAULT_VALUES["vegetation_index"]
        ),
        "vegetation_dryness": record.get(
            "vegetation_dryness", DEFAULT_VALUES["vegetation_dryness"]
        ),
        "previous_fire": record.get("previous_fire", DEFAULT_VALUES["previous_fire"]),
        "historical_fire_density": record.get(
            "historical_fire_density", DEFAULT_VALUES["historical_fire_density"]
        ),
        "seasonal_fire_frequency": record.get(
            "seasonal_fire_frequency", DEFAULT_VALUES["seasonal_fire_frequency"]
        ),
        "distance_to_historical_incident_m": record.get(
            "distance_to_historical_incident_m",
            DEFAULT_VALUES["distance_to_historical_incident_m"],
        ),
        "prediction_horizon_days": horizon or DEFAULT_VALUES["prediction_horizon_days"],
    }


def data_quality_flags(record: dict[str, Any]) -> list[str]:
    optional = (
        "temperature_c",
        "relative_humidity",
        "wind_speed_kmh",
        "rainfall_mm",
        "consecutive_dry_days",
        "vegetation_dryness",
        "historical_fire_density",
        "elevation_m",
        "slope_deg",
        "land_cover",
    )
    missing = [name for name in optional if record.get(name) is None]
    flags = [f"defaulted:{name}" for name in missing]
    if not record.get("observation_time"):
        flags.append("observation_time_missing")
    for existing in record.get("data_quality") or []:
        if existing not in flags:
            flags.append(str(existing))
    return flags


def chronological_spatial_split(
    prepared: pd.DataFrame,
    target: pd.Series,
    metadata: dict[str, Any],
    test_size: float = 0.2,
    buffer_cells: int = 1,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.Series, pd.Series, dict[str, Any]]:
    """Time-ordered split with a spatial buffer around test cells.

    When timestamps are unavailable, this falls back to a spatial holdout and
    records that fact in the returned split metadata.
    """
    if len(prepared) < 10:
        raise ValueError("At least 10 labelled records are required for evaluation")

    cells = prepared["cell_id"].tolist()
    ordered = prepared.copy()
    if metadata.get("chronological_order"):
        cutoff = max(1, int(len(ordered) * (1 - test_size)))
        train_idx = list(ordered.index[:cutoff])
        test_idx = list(ordered.index[cutoff:])
        split_kind = "chronological_with_spatial_buffer"
    else:
        unique_cells = sorted(set(cells))
        cutoff_cell = max(1, int(len(unique_cells) * (1 - test_size)))
        train_cells = set(unique_cells[:cutoff_cell])
        train_idx = [i for i, cell in enumerate(cells) if cell in train_cells]
        test_idx = [i for i, cell in enumerate(cells) if cell not in train_cells]
        split_kind = "spatial_holdout"

    if buffer_cells > 0 and metadata.get("chronological_order"):
        buffered = set()
        for index in test_idx:
            lat, lon = cells[index].split(":")
            for dlat in range(-buffer_cells, buffer_cells + 1):
                for dlon in range(-buffer_cells, buffer_cells + 1):
                    buffered.add(f"{int(lat) + dlat}:{int(lon) + dlon}")
        train_idx = [i for i in train_idx if cells[i] not in buffered]

    if not train_idx or not test_idx:
        raise ValueError("Split produced an empty side; reduce spatial_buffer_cells")

    x_train = prepared.iloc[train_idx].reset_index(drop=True)
    x_test = prepared.iloc[test_idx].reset_index(drop=True)
    y_train = target.iloc[train_idx].reset_index(drop=True)
    y_test = target.iloc[test_idx].reset_index(drop=True)
    split_info = {
        "kind": split_kind,
        "train_rows": len(train_idx),
        "test_rows": len(test_idx),
        "spatial_buffer_cells": buffer_cells,
    }
    return x_train, x_test, y_train, y_test, split_info
