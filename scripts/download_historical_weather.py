import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

import pandas as pd


# Project paths
PROJECT_DIR = Path(__file__).resolve().parent.parent
OUTPUT_DIR = PROJECT_DIR / "data" / "processed"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

OUTPUT_FILE = OUTPUT_DIR / "nilgiris_historical_weather_2012_2025.csv"

# Representative Ooty-area coordinate
LATITUDE = 11.4
LONGITUDE = 76.7

START_DATE = "2012-01-01"
END_DATE = "2025-12-31"

WEATHER_VARIABLES = [
    "temperature_2m_mean",
    "temperature_2m_max",
    "relative_humidity_2m_mean",
    "precipitation_sum",
    "wind_speed_10m_max",
]


def download_weather():
    print("Connecting to Open-Meteo historical weather API...")

    params = {
        "latitude": LATITUDE,
        "longitude": LONGITUDE,
        "start_date": START_DATE,
        "end_date": END_DATE,
        "daily": ",".join(WEATHER_VARIABLES),
        "timezone": "Asia/Kolkata",
        "models": "era5",
    }

    url = (
        "https://archive-api.open-meteo.com/v1/archive?"
        + urllib.parse.urlencode(params)
    )

    request = urllib.request.Request(
        url,
        headers={"User-Agent": "FireOff-Wildfire-Research/1.0"},
    )

    with urllib.request.urlopen(request, timeout=120) as response:
        data = json.loads(response.read().decode("utf-8"))

    if "daily" not in data:
        raise ValueError(f"Weather API response error: {data}")

    weather = pd.DataFrame(data["daily"])

    weather.rename(
        columns={
            "time": "date",
            "temperature_2m_mean": "temperature_c",
            "temperature_2m_max": "temperature_max_c",
            "relative_humidity_2m_mean": "relative_humidity",
            "precipitation_sum": "rainfall_mm",
            "wind_speed_10m_max": "wind_speed_kmh",
        },
        inplace=True,
    )

    weather["date"] = pd.to_datetime(weather["date"])

    # Check for missing dates and weather values
    expected_days = pd.date_range(START_DATE, END_DATE, freq="D")

    if len(weather) != len(expected_days):
        raise ValueError(
            f"Expected {len(expected_days)} days, received {len(weather)}"
        )

    if weather.isna().any().any():
        print("WARNING: Missing weather values detected.")

    weather["latitude"] = LATITUDE
    weather["longitude"] = LONGITUDE

    weather.to_csv(OUTPUT_FILE, index=False)

    print("\nWeather download completed!")
    print("Saved:", OUTPUT_FILE)
    print("Total daily records:", len(weather))

    print("\nWeather data preview:")
    print(weather.head().to_string(index=False))

    print("\nMissing values:")
    print(weather.isna().sum().to_string())

    print("\nDate range:")
    print(weather["date"].min(), "to", weather["date"].max())


if __name__ == "__main__":
    try:
        download_weather()
    except Exception as error:
        print("\nWeather download failed:")
        print(error)