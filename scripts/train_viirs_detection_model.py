
import json
from pathlib import Path

import joblib
import pandas as pd

from sklearn.base import clone
from sklearn.ensemble import RandomForestClassifier, GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    precision_score,
    recall_score,
    f1_score,
    balanced_accuracy_score,
    confusion_matrix,
    classification_report
)
from sklearn.model_selection import TimeSeriesSplit, cross_val_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler


# --------------------------------------------------
# 1. Load prepared dataset
# --------------------------------------------------

DATA_FILE = "data/processed/viirs_detection_training.csv"
OUTPUT_DIR = Path("backend/models/viirs_detection")

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

df = pd.read_csv(DATA_FILE)
df["date"] = pd.to_datetime(df["date"])
df = df.sort_values("date").reset_index(drop=True)

FEATURES = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year"
]

TARGET = "satellite_detection_observed"

# Earlier years for training; later years for testing
train = df[df["date"].dt.year <= 2022].copy()
test = df[df["date"].dt.year >= 2023].copy()

X_train = train[FEATURES]
y_train = train[TARGET]

X_test = test[FEATURES]
y_test = test[TARGET]

print("\n===== VIIRS DETECTION MODEL TRAINING =====")
print("Training records:", len(train))
print("Testing records:", len(test))


# --------------------------------------------------
# 2. Define candidate models
# --------------------------------------------------

models = {
    "Logistic Regression": Pipeline([
        ("scaler", StandardScaler()),
        ("model", LogisticRegression(
            class_weight="balanced",
            max_iter=2000,
            random_state=42
        ))
    ]),

    "Random Forest": RandomForestClassifier(
        n_estimators=300,
        max_depth=10,
        min_samples_leaf=5,
        class_weight="balanced",
        random_state=42,
        n_jobs=-1
    ),

    "Gradient Boosting": GradientBoostingClassifier(
        n_estimators=100,
        learning_rate=0.05,
        max_depth=2,
        min_samples_leaf=10,
        random_state=42
    )
}


# --------------------------------------------------
# 3. Chronological cross-validation
# --------------------------------------------------

cv = TimeSeriesSplit(n_splits=5)

scores = {}

print("\n===== MODEL COMPARISON =====")

for name, model in models.items():

    cv_scores = cross_val_score(
        model,
        X_train,
        y_train,
        cv=cv,
        scoring="average_precision",
        n_jobs=-1
    )

    scores[name] = cv_scores.mean()

    print(
        f"{name}: "
        f"Average PR-AUC = {cv_scores.mean():.4f}, "
        f"Std = {cv_scores.std():.4f}"
    )


# --------------------------------------------------
# 4. Select best model using training CV only
# --------------------------------------------------

best_name = max(scores, key=scores.get)
best_model = clone(models[best_name])

print("\nSelected model:", best_name)

best_model.fit(X_train, y_train)


# --------------------------------------------------
# 5. Evaluate on untouched test data
# --------------------------------------------------

predictions = best_model.predict(X_test)
probabilities = best_model.predict_proba(X_test)[:, 1]

metrics = {
    "selected_model": best_name,
    "training_period": "2012-2022",
    "testing_period": "2023-2025",
    "training_records": int(len(train)),
    "testing_records": int(len(test)),
    "test_average_precision": float(
        average_precision_score(y_test, probabilities)
    ),
    "test_precision": float(
        precision_score(y_test, predictions, zero_division=0)
    ),
    "test_recall": float(
        recall_score(y_test, predictions, zero_division=0)
    ),
    "test_f1": float(
        f1_score(y_test, predictions, zero_division=0)
    ),
    "test_balanced_accuracy": float(
        balanced_accuracy_score(y_test, predictions)
    ),
    "confusion_matrix": confusion_matrix(
        y_test, predictions
    ).tolist(),
    "cv_average_precision": {
        name: float(score)
        for name, score in scores.items()
    },
    "target": TARGET,
    "target_interpretation": (
        "Recorded VIIRS satellite detection, "
        "not confirmed wildfire occurrence."
    )
}


# --------------------------------------------------
# 6. Save model and evaluation report
# --------------------------------------------------

model_path = OUTPUT_DIR / "viirs_detection_model.joblib"
report_path = OUTPUT_DIR / "evaluation_report.json"

joblib.dump(best_model, model_path)

with open(report_path, "w", encoding="utf-8") as file:
    json.dump(metrics, file, indent=4)


# --------------------------------------------------
# 7. Display results
# --------------------------------------------------

print("\n===== TEST RESULTS: 2023-2025 =====")

print("PR-AUC:", round(metrics["test_average_precision"], 4))
print("Precision:", round(metrics["test_precision"], 4))
print("Recall:", round(metrics["test_recall"], 4))
print("F1-score:", round(metrics["test_f1"], 4))
print(
    "Balanced accuracy:",
    round(metrics["test_balanced_accuracy"], 4)
)

print("\nConfusion matrix:")
print(confusion_matrix(y_test, predictions))

print("\nClassification report:")
print(classification_report(
    y_test,
    predictions,
    zero_division=0
))

print("\n===== SAVED FILES =====")
print("Model:", model_path)
print("Report:", report_path)

print("\nTraining completed.")
print("This model estimates recorded VIIRS detection likelihood,")
print("not confirmed wildfire occurrence.")
