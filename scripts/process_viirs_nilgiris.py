import zipfile
from pathlib import Path

import pandas as pd
from shapely import wkb, contains_xy


# Project paths
PROJECT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = PROJECT_DIR / "data" / "raw"
ZIP_PATH = RAW_DIR / "viirs-snpp-2012-2025.zip"
BOUNDARY_PATH = RAW_DIR / "Districts_2011.parquet"

OUTPUT_DIR = PROJECT_DIR / "data" / "processed"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


def main():
    print("Loading Nilgiris district boundary...")

    districts = pd.read_parquet(BOUNDARY_PATH)

    row = districts[
        districts["dtname"].astype(str).str.contains(
            "nilgiri", case=False, na=False
        )
    ].iloc[0]

    polygon = wkb.loads(row["geometry"])

    print("Boundary loaded successfully.")
    print("Processing VIIRS data from 2012 to 2025...\n")

    yearly_counts = []
    all_filtered = []

    with zipfile.ZipFile(ZIP_PATH) as archive:

        for year in range(2012, 2026):
            filename = f"snpp-{year}.parquet"

            print(f"Processing {year}...")

            with archive.open(filename) as file:
                fires = pd.read_parquet(file)

            mask = contains_xy(
                polygon,
                fires["longitude"].to_numpy(),
                fires["latitude"].to_numpy()
            )

            inside = fires.loc[mask].copy()

            inside["year"] = year

            count = len(inside)

            yearly_counts.append({
                "year": year,
                "detection_count": count
            })

            if count > 0:
                all_filtered.append(inside)

            print(f"  Nilgiris detections: {count:,}")

            del fires, inside, mask

    summary = pd.DataFrame(yearly_counts)

    summary_path = OUTPUT_DIR / "nilgiris_viirs_yearly_summary.csv"
    summary.to_csv(summary_path, index=False)

    if all_filtered:
        filtered_data = pd.concat(all_filtered, ignore_index=True)

        output_path = OUTPUT_DIR / "nilgiris_viirs_detections_2012_2025.parquet"
        filtered_data.to_parquet(output_path, index=False)

        print("\nFiltered detections saved:", output_path)

    print("\nYearly summary:")
    print(summary.to_string(index=False))

    print("\nTotal detections:", summary["detection_count"].sum())
    print("Yearly summary saved:", summary_path)
    print("\nProcessing completed successfully!")


if __name__ == "__main__":
    main()