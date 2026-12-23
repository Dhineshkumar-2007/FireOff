import pandas as pd
import rasterio
from rasterio.merge import merge
from rasterio.mask import mask
from rasterio.io import MemoryFile
from shapely import wkb
from shapely.geometry import mapping
from pathlib import Path

# Input files
dem_folder = Path("data/raw/dem")
boundary_file = Path("data/raw/Districts_2011.parquet")

# Output file
output_folder = Path("data/processed")
output_folder.mkdir(parents=True, exist_ok=True)

output_file = output_folder / "nilgiris_dem_30m.tif"

print("Loading Nilgiris boundary...")

districts = pd.read_parquet(boundary_file)

nilgiris = districts[
    districts["dtname"].str.strip().str.lower() == "the nilgiris"
]

if nilgiris.empty:
    raise ValueError("Nilgiris boundary not found!")

geometry_data = nilgiris.iloc[0]["geometry"]
district_geometry = wkb.loads(bytes(geometry_data))

print("Boundary loaded:", district_geometry.geom_type)

# Open DEM tiles
dem_files = sorted(dem_folder.glob("N11_00_E*.tif"))

if len(dem_files) != 2:
    raise ValueError(f"Expected 2 DEM tiles, found {len(dem_files)}")

print("\nOpening DEM tiles...")

datasets = [
    rasterio.open(file_path)
    for file_path in dem_files
]

try:
    # Merge tiles
    print("Combining DEM tiles...")

    mosaic, transform = merge(datasets)

    metadata = datasets[0].meta.copy()

finally:
    for dataset in datasets:
        dataset.close()

metadata.update(
    driver="GTiff",
    height=mosaic.shape[1],
    width=mosaic.shape[2],
    transform=transform,
    compress="deflate"
)

# Clip to Nilgiris boundary
print("Clipping to Nilgiris boundary...")

with MemoryFile() as memory_file:

    with memory_file.open(**metadata) as temporary_dem:

        temporary_dem.write(mosaic)

        clipped, clipped_transform = mask(
            temporary_dem,
            [mapping(district_geometry)],
            crop=True,
            filled=False
        )

        clipped_data = clipped.filled(-9999)

        output_metadata = temporary_dem.meta.copy()

        output_metadata.update(
            height=clipped.shape[1],
            width=clipped.shape[2],
            transform=clipped_transform,
            nodata=-9999,
            compress="deflate"
        )

# Save clipped DEM
print("Saving clipped DEM...")

with rasterio.open(output_file, "w", **output_metadata) as destination:
    destination.write(clipped_data)

print("\nDEM clipping completed!")
print("Output:", output_file)
print("Dimensions:", clipped.shape[2], "x", clipped.shape[1])
print("CRS:", output_metadata["crs"])
print("File size:", round(output_file.stat().st_size / (1024 * 1024), 2), "MB")