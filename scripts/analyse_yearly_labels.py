import pandas as pd

file_path = "data/processed/nilgiris_weather_viirs_matched_2012_2025.csv"

df = pd.read_csv(file_path)

df["date"] = pd.to_datetime(df["date"])
df["year"] = df["date"].dt.year

yearly = df.groupby("year").agg(
    total_days=("date", "count"),
    detection_days=("satellite_detection_observed", "sum")
)

yearly["no_detection_days"] = (
    yearly["total_days"] - yearly["detection_days"]
)

yearly["detection_percentage"] = (
    yearly["detection_days"] / yearly["total_days"] * 100
)

print("\n===== YEARLY DETECTION DISTRIBUTION =====")
print(yearly.round(2))