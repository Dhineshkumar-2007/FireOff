import pandas as pd

file_path = "data/processed/nilgiris_weather_viirs_matched_2012_2025.csv"

df = pd.read_csv(file_path)

df["date"] = pd.to_datetime(df["date"])
df["month"] = df["date"].dt.month

monthly = df.groupby("month").agg(
    total_days=("date", "count"),
    detection_days=("satellite_detection_observed", "sum")
)

monthly["detection_percentage"] = (
    monthly["detection_days"] / monthly["total_days"] * 100
)

print("\n===== MONTHLY VIIRS DETECTION ANALYSIS =====")
print(monthly.round(2))

print("\n===== HIGHEST DETECTION MONTH =====")
print(monthly["detection_days"].idxmax())