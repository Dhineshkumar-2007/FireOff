import json
import joblib
import pandas as pd

MODEL_PATH = "backend/models/viirs_detection/viirs_detection_model.joblib"
CONFIG_PATH = "backend/models/viirs_detection/threshold_config.json"

FEATURES = [
    "temperature_c",
    "temperature_max_c",
    "relative_humidity",
    "rainfall_mm",
    "wind_speed_kmh",
    "month",
    "day_of_year"
]


def load_model_and_threshold():
    print("Loading model...")
    model = joblib.load(MODEL_PATH)

    print("Loading threshold configuration...")
    with open(CONFIG_PATH, "r") as file:
        config = json.load(file)

    threshold = config["selected_threshold"]

    print("Model loaded successfully!")
    print("Selected threshold:", threshold)

    return model, threshold


def predict_viirs_detection(input_data):
    model, threshold = load_model_and_threshold()

    input_df = pd.DataFrame([input_data], columns=FEATURES)

    score = model.predict_proba(input_df)[0][1]

    prediction = int(score >= threshold)

    print("\n===== VIIRS DETECTION PREDICTION =====")
    print("Detection score:", f"{score * 100:.2f}%")
    print("Selected threshold:", threshold)

    if prediction == 1:
        print("Result: Recorded VIIRS detection pattern")
    else:
        print("Result: No recorded VIIRS detection pattern")

    print("\nNote: This is not a confirmed wildfire probability.")

    return prediction, score


if __name__ == "__main__":

    # Example input conditions
    sample_input = {
        "temperature_c": 22.0,
        "temperature_max_c": 29.0,
        "relative_humidity": 45.0,
        "rainfall_mm": 0.0,
        "wind_speed_kmh": 12.0,
        "month": 3,
        "day_of_year": 75
    }

    predict_viirs_detection(sample_input)