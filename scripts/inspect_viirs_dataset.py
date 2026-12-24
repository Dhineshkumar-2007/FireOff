import pandas as pd

file_path = "data/processed/nilgiris_viirs_grid_daily.parquet"

df = pd.read_parquet(file_path)

print("\n===== VIIRS DATASET OVERVIEW =====")
print("Total records:", len(df))
print("Total grid cells:", df[["grid_lat", "grid_lon"]].drop_duplicates().shape[0])

print("\n===== COLUMNS =====")
print(df.columns.tolist())

print("\n===== MISSING VALUES =====")
print(df.isnull().sum())

print("\n===== DATE RANGE =====")
print("Start:", df["date"].min())
print("End:", df["date"].max())

print("\n===== DETECTION LABEL =====")
print(df["viirs_detection_observed"].value_counts())

print("\n===== FIRST 5 RECORDS =====")
print(df.head())