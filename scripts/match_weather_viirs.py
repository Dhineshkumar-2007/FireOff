from pathlib import Path

import pandas as pd


PROJECT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_DIR / "data" / "processed"

WEATHER_FILE = DATA_DIR / "nilgiris_historical_weather_2012_2025.csv"
VIIRS_FILE = DATA_DIR / "nilgiris_viirs_daily_summary.csv"

OUTPUT_FILE = DATA_DIR / "nilgiris_weather_viirs_matched_2012_2025.csv"


def main():
    print("Loading historical weather...")
    weather = pd.read_csv(WEATHER_FILE, parse_dates=["date"])

    print("Loading VIIRS daily summary...")
    viirs = pd.read_csv(VIIRS_FILE, parse_dates=["acq_date"])

    # Rename satellite date for matching
    viirs = viirs.rename(columns={"acq_date": "date"})

    # Ensure one record per date
    if weather["date"].duplicated().any():
        raise ValueError("Duplicate dates found in weather data.")

    if viirs["date"].duplicated().any():
        raise ValueError("Duplicate dates found in VIIRS data.")

    print("Matching weather and satellite observations...")

    matched = weather.merge(
        viirs,
        on="date",
        how="left",
        validate="one_to_one",
    )

    # Missing satellite records mean no satellite detection was recorded.
    matched["detection_count"] = (
        matched["detection_count"].fillna(0).astype(int)
    )

    matched["satellite_detection_observed"] = (
        matched["detection_count"] > 0
    ).astype(int)

    matched["observation_status"] = matched[
        "satellite_detection_observed"
    ].map({
        1: "satellite_detection",
        0: "no_satellite_detection",
    })

    matched.to_csv(OUTPUT_FILE, index=False)

    print("\nMatching completed successfully!")
    print("Output:", OUTPUT_FILE)
    print("Total daily records:", len(matched))

    print("\nObservation status:")
    print(matched["observation_status"].value_counts())

    print("\nMissing values:")
    print(matched.isna().sum().to_string())

    print("\nPreview:")
    print(matched.head().to_string(index=False))

    print(
        "\nNote: No satellite detection does NOT prove that "
        "no wildfire occurred."
    )


if __name__ == "__main__":
    main()