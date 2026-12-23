import pandas as pd

file_path = "data/processed/viirs_detection_training.csv"

df = pd.read_csv(file_path)
df["date"] = pd.to_datetime(df["date"])

train = df[df["date"].dt.year <= 2022]
test = df[df["date"].dt.year >= 2023]

print("\n===== CHRONOLOGICAL SPLIT =====")

print("\nTRAINING DATA: 2012–2022")
print("Records:", len(train))
print(train["satellite_detection_observed"].value_counts())

print("\nTESTING DATA: 2023–2025")
print("Records:", len(test))
print(test["satellite_detection_observed"].value_counts())

print("\nTraining date range:")
print(train["date"].min(), "to", train["date"].max())

print("\nTesting date range:")
print(test["date"].min(), "to", test["date"].max())