import pandas as pd
from pathlib import Path

INPUT_FILE = "data/processed/nilgiris_weather_viirs_matched_2012_2025.csv"

OUTPUT_FILE = "data/processed/viirs_detection_training.csv"

df = pd.read_csv(INPUT_FILE)

# Convert date
df["date"] = pd.to_datetime(df["date"])

# Sort chronologically
df = df.sort_values("date").reset_index(drop=True)

# Calendar features
df["month"] = df["date"].dt.month
df["day_of_year"] = df["date"].dt.dayofyear

# Model input features
feature_columns = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year"
]

# Target: recorded VIIRS detection
target_column = "satellite_detection_observed"

# Create clean dataset
training_data = df[
    ["date"] + feature_columns + [target_column]
].copy()

# Check missing values
if training_data.isnull().sum().sum() > 0:
    raise ValueError("Missing values found. Check the dataset.")

# Check target values
if not set(training_data[target_column].unique()).issubset({0, 1}):
    raise ValueError("Invalid target labels found.")

# Save dataset
Path("data/processed").mkdir(parents=True, exist_ok=True)

training_data.to_csv(OUTPUT_FILE, index=False)

print("\n===== TRAINING DATA PREPARATION =====")
print("Total records:", len(training_data))
print("Features:", feature_columns)
print("Target:", target_column)

print("\nTarget distribution:")
print(training_data[target_column].value_counts())

print("\nDate range:")
print(training_data["date"].min(), "to", training_data["date"].max())

print("\nMissing values:")
print(training_data.isnull().sum())

print("\nSaved successfully:")
print(OUTPUT_FILE)