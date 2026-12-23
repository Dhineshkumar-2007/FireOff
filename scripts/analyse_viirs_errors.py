import joblib
import pandas as pd

from sklearn.metrics import confusion_matrix

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"
DATA_PATH = "data/processed/viirs_detection_training.csv"

print("Loading trained model...")
model = joblib.load(MODEL_PATH)

print("Loading historical data...")
data = pd.read_csv(DATA_PATH)

data["date"] = pd.to_datetime(data["date"])

# Use only test data from 2023–2025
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

predicted = model.predict(X)
scores = model.predict_proba(X)[:, 1]

test_data["predicted"] = predicted
test_data["score"] = scores

# Identify prediction errors
false_positives = test_data[
    (test_data["predicted"] == 1) &
    (test_data["satellite_detection_observed"] == 0)
]

false_negatives = test_data[
    (test_data["predicted"] == 0) &
    (test_data["satellite_detection_observed"] == 1)
]

print("\n===== CONFUSION MATRIX =====")
print(confusion_matrix(actual, predicted))

print("\n===== ERROR SUMMARY =====")
print("False positives:", len(false_positives))
print("False negatives:", len(false_negatives))

print("\n===== FALSE POSITIVE EXAMPLES =====")

columns = [
    "date",
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "score"
]

if len(false_positives) > 0:
    print(false_positives[columns].head(10).to_string(index=False))
else:
    print("No false positives found.")

print("\n===== FALSE NEGATIVE EXAMPLES =====")

if len(false_negatives) > 0:
    print(false_negatives[columns].head(10).to_string(index=False))
else:
    print("No false negatives found.")

print("\nError analysis completed!")
print("Reminder: Errors refer to recorded VIIRS detection labels,")
print("not confirmed wildfire presence or absence.")