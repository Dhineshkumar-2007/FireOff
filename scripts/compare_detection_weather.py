import pandas as pd

file_path = "data/processed/nilgiris_weather_viirs_matched_2012_2025.csv"

df = pd.read_csv(file_path)

features = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh"
]

print("\n===== WEATHER COMPARISON =====")

result = df.groupby("satellite_detection_observed")[features].mean().T

result.columns = ["No recorded detection", "Detection recorded"]

print(result.round(2))

print("\n===== RECORD COUNTS =====")
print(df["satellite_detection_observed"].value_counts())