import joblib
import numpy as np
import pandas as pd

from sklearn.base import clone
from sklearn.model_selection import TimeSeriesSplit
from sklearn.metrics import (
    precision_score,
    recall_score,
    f1_score,
    balanced_accuracy_score,
    confusion_matrix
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

THRESHOLDS = [0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60]


print("Loading training data...")

data = pd.read_csv(DATA_PATH)
data["date"] = pd.to_datetime(data["date"])

# Use only 2012–2022 data for threshold selection.
train_data = data[data["date"].dt.year <= 2022].copy()
train_data = train_data.sort_values("date").reset_index(drop=True)

X = train_data[FEATURES]
y = train_data["satellite_detection_observed"]

print("Training records:", len(train_data))
print("Date range:", train_data["date"].min().date(),
      "to", train_data["date"].max().date())

print("\nLoading trained model...")
base_model = joblib.load(MODEL_PATH)

# Generate chronological out-of-fold predictions.
print("\nGenerating chronological validation predictions...")

time_split = TimeSeriesSplit(n_splits=5)
oof_scores = np.full(len(train_data), np.nan)

for fold, (train_index, validation_index) in enumerate(
    time_split.split(X), start=1
):
    fold_model = clone(base_model)

    X_fold_train = X.iloc[train_index]
    y_fold_train = y.iloc[train_index]

    X_fold_validation = X.iloc[validation_index]

    fold_model.fit(X_fold_train, y_fold_train)

    probabilities = fold_model.predict_proba(
        X_fold_validation
    )[:, 1]

    oof_scores[validation_index] = probabilities

    print(
        f"Fold {fold}: "
        f"Train={len(train_index)}, "
        f"Validation={len(validation_index)}"
    )

# Keep only records that received validation predictions.
valid = ~np.isnan(oof_scores)

y_valid = y.iloc[np.where(valid)[0]].to_numpy()
scores_valid = oof_scores[valid]

print("\nValidation records:", len(y_valid))

print("\n===== THRESHOLD COMPARISON =====")

results = []

for threshold in THRESHOLDS:
    predictions = (scores_valid >= threshold).astype(int)

    precision = precision_score(
        y_valid, predictions, zero_division=0
    )
    recall = recall_score(
        y_valid, predictions, zero_division=0
    )
    f1 = f1_score(
        y_valid, predictions, zero_division=0
    )
    balanced_accuracy = balanced_accuracy_score(
        y_valid, predictions
    )

    tn, fp, fn, tp = confusion_matrix(
        y_valid, predictions, labels=[0, 1]
    ).ravel()

    results.append({
        "threshold": threshold,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "balanced_accuracy": balanced_accuracy,
        "FP": fp,
        "FN": fn,
        "TP": tp,
        "TN": tn
    })

    print(
        f"\nThreshold: {threshold:.2f}\n"
        f"Precision: {precision:.4f}\n"
        f"Recall: {recall:.4f}\n"
        f"F1 Score: {f1:.4f}\n"
        f"Balanced Accuracy: {balanced_accuracy:.4f}\n"
        f"FP: {fp} | FN: {fn} | TP: {tp} | TN: {tn}"
    )

# Select the threshold with the highest F1 score.
best_result = max(results, key=lambda item: item["f1"])

print("\n===== SELECTED THRESHOLD =====")
print("Threshold:", best_result["threshold"])
print("F1 Score:", round(best_result["f1"], 4))
print("Precision:", round(best_result["precision"], 4))
print("Recall:", round(best_result["recall"], 4))

print("\nThreshold selection completed.")
print("Only 2012–2022 training data was used.")
print("The 2023–2025 test data remains untouched.")