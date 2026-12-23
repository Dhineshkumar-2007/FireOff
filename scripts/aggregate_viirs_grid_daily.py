
import pandas as pd

INPUT_FILE = (
    "data/processed/nilgiris_detection_weather_terrain.parquet"
)

OUTPUT_FILE = (
    "data/processed/nilgiris_viirs_grid_daily.parquet"
)

print("Loading detection, weather and terrain data...")
df = pd.read_parquet(INPUT_FILE)

# Create approximate 1 km grid identifiers.
df["grid_lat"] = df["latitude"].round(2)
df["grid_lon"] = df["longitude"].round(2)

print("Aggregating detections by grid cell and date...")

grouped = df.groupby(
    ["grid_lat", "grid_lon", "date"],
    as_index=False
).agg(
    detection_count=("frp", "size"),
    mean_frp=("frp", "mean"),
    max_frp=("frp", "max"),
    mean_elevation_m=("elevation_m", "mean"),
    mean_slope_deg=("slope_deg", "mean"),
    mean_aspect_deg=("aspect_deg", "mean"),
    temperature_c=("temperature_c", "first"),
    temperature_max_c=("temperature_max_c", "first"),
    relative_humidity=("relative_humidity", "first"),
    rainfall_mm=("rainfall_mm", "first"),
    wind_speed_kmh=("wind_speed_kmh", "first"),
    high_confidence_count=(
        "confidence",
        lambda x: (x == "high").sum()
    ),
    nominal_confidence_count=(
        "confidence",
        lambda x: (x == "nominal").sum()
    ),
    low_confidence_count=(
        "confidence",
        lambda x: (x == "low").sum()
    ),
    daytime_count=("daynight", lambda x: (x == "D").sum()),
    nighttime_count=("daynight", lambda x: (x == "N").sum())
)

grouped["year"] = pd.to_datetime(grouped["date"]).dt.year

# This is an observed satellite-detection label,
# not a ground-verified wildfire label.
grouped["viirs_detection_observed"] = 1

print("Saving aggregated dataset...")
grouped.to_parquet(OUTPUT_FILE, index=False)

print("\nAggregation completed!")
print("Output:", OUTPUT_FILE)
print("Grid-cell/date records:", len(grouped))
print("Unique grid cells:", grouped[
    ["grid_lat", "grid_lon"]
].drop_duplicates().shape[0])

print("\nDataset preview:")
print(grouped.head().to_string())

print("\nMissing values:")
print(grouped.isna().sum().to_string())
