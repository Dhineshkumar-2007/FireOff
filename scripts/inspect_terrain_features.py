import rasterio
import numpy as np

path = "data/processed/nilgiris_terrain_features.tif"

with rasterio.open(path) as src:
    print("CRS:", src.crs)
    print("Dimensions:", src.width, "x", src.height)
    print("Number of bands:", src.count)

    band_names = [
        "Elevation (metres)",
        "Slope (degrees)",
        "Aspect (degrees)"
    ]

    for index, name in enumerate(band_names, start=1):
        data = src.read(index, masked=True)
        values = data.compressed()

        print(f"\n{name}")
        print("Minimum:", round(float(values.min()), 2))
        print("Maximum:", round(float(values.max()), 2))
        print("Mean:", round(float(values.mean()), 2))
        print("Valid pixels:", len(values))
        print("Missing pixels:", int(data.mask.sum()))