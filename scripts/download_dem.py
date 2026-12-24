import requests
from pathlib import Path

output_dir = Path("data/raw/dem")
output_dir.mkdir(parents=True, exist_ok=True)

tiles = [
    "N11_00_E076_00",
    "N11_00_E077_00",
]

base_url = "https://copernicus-dem-30m.s3.amazonaws.com/"

for tile in tiles:
    filename = f"Copernicus_DSM_COG_10_{tile}_DEM.tif"

    url = (
        f"{base_url}"
        f"Copernicus_DSM_COG_10_{tile}_DEM/"
        f"{filename}"
    )

    destination = output_dir / f"{tile}.tif"

    print(f"\nDownloading {tile}...")

    response = requests.get(
        url,
        stream=True,
        timeout=120
    )
    response.raise_for_status()

    with open(destination, "wb") as file:
        for chunk in response.iter_content(1024 * 1024):
            if chunk:
                file.write(chunk)

    print(f"Saved: {destination}")
    print(f"Size: {destination.stat().st_size / (1024 * 1024):.2f} MB")

print("\nBoth DEM downloads completed!")