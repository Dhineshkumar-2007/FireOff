import joblib
import pandas as pd

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"
DATA_PATH = "data/processed/viirs_detection_training.csv"

print("Loading model...")
model = joblib.load(MODEL_PATH)

print("Loading dataset...")
data = pd.read_csv(DATA_PATH)

data["date"] = pd.to_datetime(data["date"])

# Test period only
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

X = test_data[features]

test_data["predicted"] = model.predict(X)

# Identify false negatives and false positives
test_data["false_negative"] = (
    (test_data["satellite_detection_observed"] == 1) &
    (test_data["predicted"] == 0)
)

test_data["false_positive"] = (
    (test_data["satellite_detection_observed"] == 0) &
    (test_data["predicted"] == 1)
)

# Monthly analysis
monthly = test_data.groupby("month").agg(
    total_records=("date", "count"),
    actual_detections=("satellite_detection_observed", "sum"),
    false_negatives=("false_negative", "sum"),
    false_positives=("false_positive", "sum")
)

monthly["miss_rate_percent"] = (
    monthly["false_negatives"] /
    monthly["actual_detections"].replace(0, float("nan")) * 100
)

print("\n===== MONTHLY ERROR ANALYSIS =====")
print(monthly.round(2).to_string())

print("\nMonthly error analysis completed!")
print("Reminder: Errors refer to recorded VIIRS detections,")
print("not confirmed wildfire presence or absence.")