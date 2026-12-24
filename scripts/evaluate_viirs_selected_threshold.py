import joblib
import pandas as pd

from sklearn.metrics import (
    precision_score,
    recall_score,
    f1_score,
    balanced_accuracy_score,
    confusion_matrix,
    classification_report
)

DATA_PATH = "data/processed/viirs_detection_training.csv"
MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"

FEATURES = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year"
]

SELECTED_THRESHOLD = 0.35

print("Loading test dataset...")

data = pd.read_csv(DATA_PATH)
data["date"] = pd.to_datetime(data["date"])

# Use only the untouched 2023–2025 test data.
test_data = data[data["date"].dt.year >= 2023].copy()
test_data = test_data.sort_values("date")

X_test = test_data[FEATURES]
y_test = test_data["satellite_detection_observed"]

print("Test records:", len(test_data))
print(
    "Test period:",
    test_data["date"].min().date(),
    "to",
    test_data["date"].max().date()
)

print("\nLoading trained model...")
model = joblib.load(MODEL_PATH)

print("Generating predictions...")

probabilities = model.predict_proba(X_test)[:, 1]

predictions = (
    probabilities >= SELECTED_THRESHOLD
).astype(int)

precision = precision_score(
    y_test, predictions, zero_division=0
)

recall = recall_score(
    y_test, predictions, zero_division=0
)

f1 = f1_score(
    y_test, predictions, zero_division=0
)

balanced_accuracy = balanced_accuracy_score(
    y_test, predictions
)

tn, fp, fn, tp = confusion_matrix(
    y_test, predictions, labels=[0, 1]
).ravel()

print("\n===== FINAL TEST RESULTS =====")
print("Selected threshold:", SELECTED_THRESHOLD)
print("Precision:", round(precision, 4))
print("Recall:", round(recall, 4))
print("F1 Score:", round(f1, 4))
print("Balanced Accuracy:", round(balanced_accuracy, 4))

print("\n===== CONFUSION MATRIX =====")
print("True Negatives:", tn)
print("False Positives:", fp)
print("False Negatives:", fn)
print("True Positives:", tp)

print("\n===== CLASSIFICATION REPORT =====")
print(
    classification_report(
        y_test,
        predictions,
        target_names=[
            "No recorded VIIRS detection",
            "Recorded VIIRS detection"
        ],
        zero_division=0
    )
)

print("\nEvaluation completed.")