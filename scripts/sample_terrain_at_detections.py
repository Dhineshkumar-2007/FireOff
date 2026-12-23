
import pandas as pd
import numpy as np
import rasterio
from pyproj import Transformer

DETECTIONS_FILE = (
    "data/processed/nilgiris_viirs_detections_2012_2025.parquet"
)

TERRAIN_FILE = "data/processed/nilgiris_terrain_features.tif"

OUTPUT_FILE = (
    "data/processed/nilgiris_viirs_detections_with_terrain.parquet"
)

print("Loading Nilgiris VIIRS detections...")
df = pd.read_parquet(DETECTIONS_FILE)

print("Total detections:", len(df))

print("Opening terrain raster...")

with rasterio.open(TERRAIN_FILE) as src:
    print("Raster CRS:", src.crs)
    print("Raster bands:", src.count)

    if src.count < 3:
        raise ValueError("Terrain raster must contain 3 bands.")

    # Convert VIIRS coordinates from EPSG:4326
    # to the terrain raster CRS.
    transformer = Transformer.from_crs(
        "EPSG:4326",
        src.crs,
        always_xy=True
    )

    x, y = transformer.transform(
        df["longitude"].to_numpy(),
        df["latitude"].to_numpy()
    )

    coordinates = list(zip(x, y))

    print("Sampling elevation, slope and aspect...")

    sampled = list(
        src.sample(
            coordinates,
            indexes=[1, 2, 3],
            masked=True
        )
    )

    values = np.ma.asarray(sampled)

    values = values.astype(float).filled(np.nan)

    df["elevation_m"] = values[:, 0]
    df["slope_deg"] = values[:, 1]
    df["aspect_deg"] = values[:, 2]

    # Aspect -1 represents flat terrain.
    df["aspect_deg"] = df["aspect_deg"].replace(-1, np.nan)

df["terrain_valid"] = df[
    ["elevation_m", "slope_deg", "aspect_deg"]
].notna().any(axis=1)

print("Saving output...")
df.to_parquet(OUTPUT_FILE, index=False)

print("\nTerrain sampling completed!")
print("Output:", OUTPUT_FILE)
print("Total detections:", len(df))
print("Valid terrain records:", int(df["terrain_valid"].sum()))
print("Missing terrain records:", int((~df["terrain_valid"]).sum()))

print("\nTerrain summary:")
print(df[["elevation_m", "slope_deg", "aspect_deg"]].describe())
