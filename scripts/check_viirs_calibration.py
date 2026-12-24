import joblib
import pandas as pd
from sklearn.metrics import brier_score_loss

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"
DATA_PATH = "data/processed/viirs_detection_training.csv"

print("Loading trained model...")
model = joblib.load(MODEL_PATH)

print("Loading historical dataset...")
data = pd.read_csv(DATA_PATH)

# Use only the independent test period: 2023–2025
data["date"] = pd.to_datetime(data["date"])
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

X_test = test_data[features]
y_test = test_data["satellite_detection_observed"]

# Get model scores
predictions = model.predict_proba(X_test)[:, 1]

# Calculate Brier score
brier = brier_score_loss(y_test, predictions)

test_data["predicted_score"] = predictions

# Group predictions into score ranges
bins = [0, 0.1, 0.2, 0.3, 0.4, 0.5,
        0.6, 0.7, 0.8, 0.9, 1.0]

test_data["score_group"] = pd.cut(
    test_data["predicted_score"],
    bins=bins,
    include_lowest=True
)

calibration = test_data.groupby(
    "score_group",
    observed=False
).agg(
    records=("satellite_detection_observed", "count"),
    average_predicted_score=("predicted_score", "mean"),
    actual_detection_rate=("satellite_detection_observed", "mean")
)

print("\n===== CALIBRATION TEST =====")
print("Test period: 2023–2025")
print("Total test records:", len(test_data))
print(f"Brier Score: {brier:.4f}")

print("\n===== PREDICTED SCORE VS ACTUAL RATE =====")
print(calibration.to_string())

print("\nCalibration test completed!")
print("Lower Brier scores are better.")
print("Scores measure recorded VIIRS detection patterns,")
print("not confirmed wildfire probabilities.")