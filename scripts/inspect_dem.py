import rasterio
from pathlib import Path

dem_folder = Path("data/raw/dem")

for file_path in dem_folder.glob("*.tif"):

    print("\n------------------------------")
    print("File:", file_path.name)

    with rasterio.open(file_path) as dataset:

        print("CRS:", dataset.crs)
        print("Resolution:", dataset.res)
        print("Dimensions:", dataset.width, "x", dataset.height)
        print("Bounds:", dataset.bounds)

        elevation = dataset.read(1, masked=True)

        print("Minimum elevation:", elevation.min(), "metres")
        print("Maximum elevation:", elevation.max(), "metres")

print("\nDEM inspection completed!")