
import joblib
import pandas as pd

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"

print("Loading trained model...")

model = joblib.load(MODEL_PATH)

print("Model loaded successfully!")

# Sample weather input
sample = pd.DataFrame([{
    "temperature_c": 22.0,
    "temperature_max_c": 29.0,
    "relative_humidity": 45.0,
    "rainfall_mm": 0.0,
    "wind_speed_kmh": 12.0,
    "month": 3,
    "day_of_year": 75
}])

# Generate prediction
prediction = model.predict(sample)[0]

probability = model.predict_proba(sample)[0][1]

print("\n===== MODEL PREDICTION =====")

print("Input conditions:")
print(sample.to_string(index=False))

print("\nPredicted class:", prediction)

print(
    "Estimated recorded-detection score:",
    round(probability * 100, 2), "%"
)

if prediction == 1:
    print("Model output: Detection-pattern class")
else:
    print("Model output: No-detection-pattern class")

print("\nModel test completed!")
print("This is a VIIRS detection-pattern estimate,")
print("NOT a confirmed wildfire probability.")
