import numpy as np
import rasterio

from pathlib import Path
from rasterio.warp import (
    calculate_default_transform,
    reproject,
    Resampling
)
from rasterio.fill import fillnodata


# Input and output paths
input_file = Path("data/processed/nilgiris_dem_30m.tif")

output_folder = Path("data/processed")
output_folder.mkdir(parents=True, exist_ok=True)

output_file = output_folder / "nilgiris_terrain_features.tif"

target_crs = "EPSG:32643"
nodata = -9999.0


print("Loading Nilgiris DEM...")

with rasterio.open(input_file) as source:

    source_data = source.read(1).astype(np.float32)

    source_valid = (
        (source_data != source.nodata)
        & np.isfinite(source_data)
    )

    # Calculate projected raster dimensions
    transform, width, height = calculate_default_transform(
        source.crs,
        target_crs,
        source.width,
        source.height,
        *source.bounds,
        resolution=30
    )

    elevation = np.full(
        (height, width),
        nodata,
        dtype=np.float32
    )

    print("Reprojecting DEM to UTM Zone 43N...")

    reproject(
        source=rasterio.band(source, 1),
        destination=elevation,
        src_transform=source.transform,
        src_crs=source.crs,
        src_nodata=source.nodata,
        dst_transform=transform,
        dst_crs=target_crs,
        dst_nodata=nodata,
        resampling=Resampling.bilinear
    )


# Identify valid pixels
valid = (
    (elevation != nodata)
    & np.isfinite(elevation)
)

print("Calculating terrain features...")

# Fill small gaps for derivative calculations
filled = fillnodata(
    elevation,
    mask=valid.astype(np.uint8),
    max_search_distance=10,
    smoothing_iterations=0
)

# Pixel size in metres
pixel_x = abs(transform.a)
pixel_y = abs(transform.e)

# Calculate elevation gradients
gradient_y, gradient_x = np.gradient(
    filled,
    pixel_y,
    pixel_x
)

# Calculate slope in degrees
slope = np.degrees(
    np.arctan(
        np.sqrt(gradient_x**2 + gradient_y**2)
    )
)

# Calculate aspect in degrees clockwise from north
aspect = np.degrees(
    np.arctan2(-gradient_x, gradient_y)
)

aspect = (aspect + 360) % 360

# Flat areas have undefined aspect
flat = (np.sqrt(gradient_x**2 + gradient_y**2) < 0.000001)

aspect[flat] = -1

# Restore nodata outside the district
elevation[~valid] = nodata
slope[~valid] = nodata
aspect[~valid] = nodata

# Prepare three-band output
terrain = np.stack([
    elevation,
    slope.astype(np.float32),
    aspect.astype(np.float32)
])

metadata = {
    "driver": "GTiff",
    "height": height,
    "width": width,
    "count": 3,
    "dtype": "float32",
    "crs": target_crs,
    "transform": transform,
    "nodata": nodata,
    "compress": "deflate"
}

print("Saving terrain features...")

with rasterio.open(output_file, "w", **metadata) as destination:

    destination.write(terrain)

    destination.set_band_description(1, "elevation_m")
    destination.set_band_description(2, "slope_degrees")
    destination.set_band_description(3, "aspect_degrees_clockwise_from_north")

print("\nTerrain feature calculation completed!")
print("Output:", output_file)
print("Dimensions:", width, "x", height)
print("CRS:", target_crs)
print("Pixel size:", pixel_x, "x", pixel_y, "metres")
print("File size:", round(output_file.stat().st_size / (1024 * 1024), 2), "MB")