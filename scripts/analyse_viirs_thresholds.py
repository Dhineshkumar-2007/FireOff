import joblib
import pandas as pd

from sklearn.metrics import (
    precision_score,
    recall_score,
    f1_score,
    balanced_accuracy_score,
    confusion_matrix
)

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"
DATA_PATH = "data/processed/viirs_detection_training.csv"

print("Loading model...")
model = joblib.load(MODEL_PATH)

print("Loading dataset...")
data = pd.read_csv(DATA_PATH)

data["date"] = pd.to_datetime(data["date"])

# Use the independent test period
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
actual = test_data["satellite_detection_observed"]

scores = model.predict_proba(X)[:, 1]

thresholds = [0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60]

print("\n===== THRESHOLD COMPARISON =====")

for threshold in thresholds:

    predicted = (scores >= threshold).astype(int)

    precision = precision_score(
        actual, predicted, zero_division=0
    )

    recall = recall_score(
        actual, predicted, zero_division=0
    )

    f1 = f1_score(
        actual, predicted, zero_division=0
    )

    balanced = balanced_accuracy_score(
        actual, predicted
    )

    tn, fp, fn, tp = confusion_matrix(
        actual, predicted, labels=[0, 1]
    ).ravel()

    print(f"\nThreshold: {threshold:.2f}")
    print(f"Precision: {precision:.4f}")
    print(f"Recall: {recall:.4f}")
    print(f"F1 Score: {f1:.4f}")
    print(f"Balanced Accuracy: {balanced:.4f}")
    print(f"False Positives: {fp}")
    print(f"False Negatives: {fn}")
    print(f"True Positives: {tp}")
    print(f"True Negatives: {tn}")

print("\nThreshold analysis completed!")
print("Reminder: Predictions refer to recorded VIIRS detection patterns,")
print("not confirmed wildfire occurrence.")