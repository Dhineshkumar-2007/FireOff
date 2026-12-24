import joblib
import pandas as pd

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"

print("Loading trained model...")
model = joblib.load(MODEL_PATH)
print("Model loaded successfully!\n")

scenarios = pd.DataFrame([
    {
        "condition": "Hot and dry",
        "temperature_c": 22.0,
        "temperature_max_c": 29.0,
        "relative_humidity": 45.0,
        "rainfall_mm": 0.0,
        "wind_speed_kmh": 12.0,
        "month": 3,
        "day_of_year": 75
    },
    {
        "condition": "Humid and rainy",
        "temperature_c": 15.0,
        "temperature_max_c": 19.0,
        "relative_humidity": 90.0,
        "rainfall_mm": 12.0,
        "wind_speed_kmh": 8.0,
        "month": 7,
        "day_of_year": 196
    },
    {
        "condition": "Warm and dry",
        "temperature_c": 20.0,
        "temperature_max_c": 26.0,
        "relative_humidity": 55.0,
        "rainfall_mm": 0.0,
        "wind_speed_kmh": 10.0,
        "month": 4,
        "day_of_year": 105
    },
    {
        "condition": "Cool and wet",
        "temperature_c": 13.0,
        "temperature_max_c": 17.0,
        "relative_humidity": 85.0,
        "rainfall_mm": 8.0,
        "wind_speed_kmh": 9.0,
        "month": 8,
        "day_of_year": 225
    },
    {
        "condition": "Dry January",
        "temperature_c": 17.0,
        "temperature_max_c": 24.0,
        "relative_humidity": 60.0,
        "rainfall_mm": 0.0,
        "wind_speed_kmh": 10.0,
        "month": 1,
        "day_of_year": 15
    }
])

features = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year"
]

scores = model.predict_proba(scenarios[features])[:, 1]

print("===== WEATHER SCENARIO TEST =====\n")

for condition, score in zip(scenarios["condition"], scores):
    print(f"{condition}: {score * 100:.2f}%")

print("\nScenario testing completed!")
print("Note: Scores represent recorded VIIRS detection patterns,")
print("not confirmed wildfire probabilities.")