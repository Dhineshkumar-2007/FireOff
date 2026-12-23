import joblib
import pandas as pd

from sklearn.metrics import (
    average_precision_score,
    precision_score,
    recall_score,
    f1_score,
    balanced_accuracy_score,
    brier_score_loss
)

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"
DATA_PATH = "data/processed/viirs_detection_training.csv"

print("Loading trained model...")
model = joblib.load(MODEL_PATH)

print("Loading historical dataset...")
data = pd.read_csv(DATA_PATH)

data["date"] = pd.to_datetime(data["date"])

features = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year"
]

print("\n===== YEAR-WISE MODEL PERFORMANCE =====")

for year in [2023, 2024, 2025]:

    yearly_data = data[data["date"].dt.year == year]

    X = yearly_data[features]
    y = yearly_data["satellite_detection_observed"]

    predictions = model.predict(X)
    scores = model.predict_proba(X)[:, 1]

    print(f"\n----- YEAR {year} -----")
    print("Total records:", len(yearly_data))
    print("Recorded detection days:", int(y.sum()))

    print(f"PR-AUC: {average_precision_score(y, scores):.4f}")
    print(f"Precision: {precision_score(y, predictions, zero_division=0):.4f}")
    print(f"Recall: {recall_score(y, predictions, zero_division=0):.4f}")
    print(f"F1 Score: {f1_score(y, predictions, zero_division=0):.4f}")
    print(f"Balanced Accuracy: {balanced_accuracy_score(y, predictions):.4f}")
    print(f"Brier Score: {brier_score_loss(y, scores):.4f}")

print("\nYear-wise testing completed!")
print("Reminder: Target is recorded VIIRS detection, not confirmed wildfire.")