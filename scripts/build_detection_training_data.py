
import pandas as pd

DETECTIONS_FILE = (
    "data/processed/nilgiris_viirs_detections_with_terrain.parquet"
)

WEATHER_FILE = (
    "data/processed/nilgiris_historical_weather_2012_2025.csv"
)

OUTPUT_FILE = (
    "data/processed/nilgiris_detection_weather_terrain.parquet"
)

print("Loading detection and terrain data...")
detections = pd.read_parquet(DETECTIONS_FILE)

print("Loading historical weather data...")
weather = pd.read_csv(WEATHER_FILE)

# Match detection dates with daily weather dates.
detections["date"] = pd.to_datetime(
    detections["acq_date"]
).dt.strftime("%Y-%m-%d")

weather["date"] = pd.to_datetime(
    weather["date"]
).dt.strftime("%Y-%m-%d")

weather_columns = [
    "date",
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh"
]

print("Joining weather with detection records...")

result = detections.merge(
    weather[weather_columns],
    on="date",
    how="left",
    validate="many_to_one"
)

# This label means a VIIRS detection was observed.
# It does NOT confirm a ground-verified wildfire.
result["viirs_detection_observed"] = 1

result.to_parquet(OUTPUT_FILE, index=False)

print("\nDataset created successfully!")
print("Output:", OUTPUT_FILE)
print("Total detection records:", len(result))

print("\nMissing weather values:")
print(
    result[weather_columns[1:]]
    .isna()
    .sum()
)

print("\nAvailable features:")
print(result.columns.tolist())
