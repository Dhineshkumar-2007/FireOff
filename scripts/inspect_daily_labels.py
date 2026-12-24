import pandas as pd

file_path = "data/processed/nilgiris_weather_viirs_matched_2012_2025.csv"

df = pd.read_csv(file_path)

print("\n===== DAILY DATASET =====")
print("Total daily records:", len(df))

print("\n===== OBSERVATION STATUS =====")
print(df["observation_status"].value_counts())

print("\n===== DETECTION LABEL =====")
print(df["satellite_detection_observed"].value_counts())

print("\n===== SAMPLE RECORDS =====")
print(df.head())

print("\n===== DATASET DATE RANGE =====")
print("Start:", df["date"].min())
print("End:", df["date"].max())