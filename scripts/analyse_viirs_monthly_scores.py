import joblib
import pandas as pd

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"
DATA_PATH = "data/processed/viirs_detection_training.csv"

print("Loading model...")
model = joblib.load(MODEL_PATH)

print("Loading dataset...")
data = pd.read_csv(DATA_PATH)

data["date"] = pd.to_datetime(data["date"])

# Use test period only
test_data = data[data["date"].dt.year >= 2023].copy()

features = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year"
]

test_data["predicted_score"] = model.predict_proba(
    test_data[features]
)[:, 1]

# Monthly comparison
monthly = test_data.groupby("month").agg(
    total_days=("date", "count"),
    actual_detections=("satellite_detection_observed", "sum"),
    average_predicted_score=("predicted_score", "mean"),
    actual_detection_rate=("satellite_detection_observed", "mean")
)

monthly["actual_detection_rate"] *= 100
monthly["average_predicted_score"] *= 100

print("\n===== MONTHLY SCORE ANALYSIS =====")

print(monthly.round(2).to_string())

print("\nMonthly score analysis completed!")
print("Scores represent recorded VIIRS detection patterns,")
print("not confirmed wildfire probabilities.")