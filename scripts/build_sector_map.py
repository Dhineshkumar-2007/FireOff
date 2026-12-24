#!/usr/bin/env python3
"""Build the offline Mudumalai-04 sector map assets.

Inputs (downloaded separately, not committed):
  * NASA SRTM 1-arcsecond tile N11E076.hgt
    https://s3.amazonaws.com/elevation-tiles-prod/skadi/N11/N11E076.hgt.gz
  * Protomaps daily OSM basemap extract (PMTiles), extracted with the official
    `pmtiles` CLI:
      pmtiles extract https://build.protomaps.com/YYYYMMDD.pmtiles \
        public/map/mudumalai-04.pmtiles \
        --bbox=76.4564,11.6010,76.4931,11.6370 --minzoom=10 --maxzoom=15

Outputs (committed so the PWA works fully offline):
  * public/map/hillshade/{z}/{x}/{y}.png  (transparent hillshade tiles, z11-15)
  * src/data/sectorElevation.js           (40x40 cell-centre SRTM elevations)
  * public/map/ATTRIBUTION.md             (data source + licence notes)

Usage:
  python scripts/build_sector_map.py --hgt path/to/N11E076.hgt
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import subprocess
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

# Sector: 4 km x 4 km inside Mudumalai National Park (Nilgiris, Tamil Nadu).
MIN_LAT = 11.6010
MAX_LAT = 11.6370
MIN_LON = 76.4564
MAX_LON = 76.4931
GRID_SIZE = 40

SRTM_TILE_LAT = 11  # N11E076
SRTM_TILE_LON = 76
SRTM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/skadi/N11/N11E076.hgt.gz"
PMTILES_SOURCE = "https://build.protomaps.com/20261222.pmtiles"
PMTILES_BBOX = f"{MIN_LON},{MIN_LAT},{MAX_LON},{MAX_LAT}"

HILLSHADE_MIN_ZOOM = 11
HILLSHADE_MAX_ZOOM = 15
HILLSHADE_AZIMUTH_DEG = 315.0  # NW light, standard cartographic hillshade
HILLSHADE_ALTITUDE_DEG = 45.0
HILLSHADE_Z_FACTOR = 1.6


def lonlat_to_tile(lat: float, lon: float, zoom: int) -> tuple[int, int]:
    n = 2**zoom
    x = int((lon + 180.0) / 360.0 * n)
    lat_rad = math.radians(lat)
    y = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return max(0, min(n - 1, x)), max(0, min(n - 1, y))


def tile_to_lon(x: float, zoom: int) -> float:
    return x / 2**zoom * 360.0 - 180.0


def tile_to_lat(y, zoom: int):
    n = math.pi - 2.0 * math.pi * y / 2**zoom
    return np.degrees(np.arctan(np.sinh(n)))


class SrtmTile:
    def __init__(self, hgt_path: Path):
        raw = np.fromfile(hgt_path, dtype=">i2")
        side = int(round(math.sqrt(raw.size)))
        if side * side != raw.size:
            raise ValueError(f"Unexpected HGT size: {raw.size}")
        self.side = side
        data = raw.reshape(side, side).astype(np.float64)
        data[data <= -32000] = np.nan  # void values
        if np.isnan(data).any():
            fill = np.nanmedian(data)
            data = np.where(np.isnan(data), fill, data)
        self.data = data
        self.north_lat = SRTM_TILE_LAT + 1.0
        self.west_lon = float(SRTM_TILE_LON)

    def sample(self, lat: np.ndarray | float, lon: np.ndarray | float):
        lat_arr = np.asarray(lat, dtype=np.float64)
        lon_arr = np.asarray(lon, dtype=np.float64)
        row = (self.north_lat - lat_arr) * (self.side - 1) / 1.0
        col = (lon_arr - self.west_lon) * (self.side - 1) / 1.0
        row = np.clip(row, 0, self.side - 1.000001)
        col = np.clip(col, 0, self.side - 1.000001)
        r0 = np.floor(row).astype(np.int64)
        c0 = np.floor(col).astype(np.int64)
        fr = row - r0
        fc = col - c0
        z00 = self.data[r0, c0]
        z01 = self.data[r0, c0 + 1]
        z10 = self.data[r0 + 1, c0]
        z11 = self.data[r0 + 1, c0 + 1]
        value = (
            z00 * (1 - fr) * (1 - fc)
            + z01 * (1 - fr) * fc
            + z10 * fr * (1 - fc)
            + z11 * fr * fc
        )
        return value


def render_hillshade_tile(dem: SrtmTile, zoom: int, x: int, y: int) -> Image.Image:
    size = 256
    px = (np.arange(size) + 0.5) / size
    lon_1d = x + px
    lat_1d = y + px
    lon_grid = tile_to_lon(lon_1d[None, :], zoom)
    lat_grid = tile_to_lat(lat_1d[:, None], zoom)
    lon_grid = np.broadcast_to(lon_grid, (size, size))
    lat_grid = np.broadcast_to(lat_grid, (size, size))

    inside = (
        (lat_grid >= MIN_LAT)
        & (lat_grid <= MAX_LAT)
        & (lon_grid >= MIN_LON)
        & (lon_grid <= MAX_LON)
    )

    z = dem.sample(lat_grid, lon_grid)
    # Neighbour gradients in metres using 1 arc-second (~30 m at this latitude).
    d_lat = 1.0 / 3600.0
    d_lon = 1.0 / 3600.0
    z_east = dem.sample(lat_grid, lon_grid + d_lon)
    z_west = dem.sample(lat_grid, lon_grid - d_lon)
    z_north = dem.sample(lat_grid + d_lat, lon_grid)
    z_south = dem.sample(lat_grid - d_lat, lon_grid)

    east_m = 111320.0 * math.cos(math.radians((MIN_LAT + MAX_LAT) / 2.0)) * d_lon
    north_m = 111132.0 * d_lat
    dzdx = (z_east - z_west) / (2.0 * east_m)
    dzdy = (z_north - z_south) / (2.0 * north_m)

    slope = np.arctan(HILLSHADE_Z_FACTOR * np.hypot(dzdx, dzdy))
    aspect = np.arctan2(-dzdx, -dzdy)  # downslope azimuth, clockwise from north
    zenith = math.radians(90.0 - HILLSHADE_ALTITUDE_DEG)
    azimuth = math.radians(HILLSHADE_AZIMUTH_DEG)

    shade = np.cos(zenith) * np.cos(slope) + np.sin(zenith) * np.sin(slope) * np.cos(
        azimuth - aspect
    )
    flat_shade = math.cos(zenith)
    delta = shade - flat_shade

    rgba = np.zeros((size, size, 4), dtype=np.uint8)
    shadow = delta < 0
    highlight = delta > 0

    # Dark cool shadows and warm highlights; flat terrain stays transparent so
    # the vector basemap colours show through.
    shadow_alpha = np.clip(-delta * 1.55, 0.0, 0.78)
    highlight_alpha = np.clip(delta * 1.15, 0.0, 0.32)

    rgba[..., 0] = np.where(shadow, 2, 246)
    rgba[..., 1] = np.where(shadow, 6, 241)
    rgba[..., 2] = np.where(shadow, 23, 222)
    alpha = np.where(shadow, shadow_alpha, np.where(highlight, highlight_alpha, 0.0))
    rgba[..., 3] = np.where(inside, np.clip(alpha * 255.0, 0, 255), 0).astype(np.uint8)
    return Image.fromarray(rgba, mode="RGBA")


def write_hillshade_tiles(dem: SrtmTile, out_dir: Path) -> int:
    written = 0
    for zoom in range(HILLSHADE_MIN_ZOOM, HILLSHADE_MAX_ZOOM + 1):
        x0, y0 = lonlat_to_tile(MAX_LAT, MIN_LON, zoom)
        x1, y1 = lonlat_to_tile(MIN_LAT, MAX_LON, zoom)
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                tile = render_hillshade_tile(dem, zoom, x, y)
                alpha = np.asarray(tile)[..., 3]
                if int(alpha.max()) == 0:
                    continue
                tile_dir = out_dir / str(zoom) / str(x)
                tile_dir.mkdir(parents=True, exist_ok=True)
                tile.save(tile_dir / f"{y}.png", optimize=True)
                written += 1
    return written


def write_elevation_module(dem: SrtmTile, out_path: Path) -> None:
    rows = []
    for gy in range(GRID_SIZE):
        lat = MAX_LAT - (gy + 0.5) / GRID_SIZE * (MAX_LAT - MIN_LAT)
        row = []
        for gx in range(GRID_SIZE):
            lon = MIN_LON + (gx + 0.5) / GRID_SIZE * (MAX_LON - MIN_LON)
            row.append(round(float(dem.sample(lat, lon)), 1))
        rows.append(row)
    payload = {
        "sector": "Mudumalai-04",
        "source": "NASA SRTM 1-arcsecond (N11E076)",
        "sourceUrl": SRTM_URL,
        "license": "Public domain (NASA/USGS SRTM)",
        "bounds": [MIN_LAT, MAX_LAT, MIN_LON, MAX_LON],
        "resolutionMeters": 100,
        "gridSize": GRID_SIZE,
        "elevations": rows,
    }
    js = (
        "// Generated by scripts/build_sector_map.py - do not edit by hand.\n"
        "// Source: NASA SRTM 1-arcsecond N11E076 (public domain).\n"
        f"export const SECTOR_ELEVATION_META = {json.dumps({k: v for k, v in payload.items() if k != 'elevations'}, indent=2)};\n\n"
        f"export const SECTOR_ELEVATIONS = {json.dumps(rows)};\n\nexport default SECTOR_ELEVATIONS;\n"
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(js, encoding="utf-8")


def write_attribution(out_path: Path) -> None:
    text = f"""# Mudumalai-04 offline map data

Sector bbox: `{MIN_LON}..{MAX_LON} E`, `{MIN_LAT}..{MAX_LAT} N` (~4 km x 4 km),
inside Mudumalai National Park, Nilgiris district, Tamil Nadu (about 33 km
north-west of Ooty town). The sector does not cover Ooty town.

## Vector basemap (PMTiles)

- File: `public/map/mudumalai-04.pmtiles`
- Source: Protomaps daily build `{PMTILES_SOURCE}` (OpenStreetMap data,
  © OpenStreetMap contributors, ODbL 1.0; Natural Earth, public domain).
- Extract command:
  `pmtiles extract {PMTILES_SOURCE} public/map/mudumalai-04.pmtiles --bbox={PMTILES_BBOX} --minzoom=10 --maxzoom=15`
- Attribution shown in the map UI: © OpenStreetMap contributors (ODbL),
  Protomaps.

## Elevation hillshade

- Source: NASA SRTM 1-arcsecond tile `N11E076` ({SRTM_URL}, public domain).
- Hillshade tiles: `public/map/hillshade/{{z}}/{{x}}/{{y}}.png` (z11-15),
  generated by `scripts/build_sector_map.py` (azimuth 315°, altitude 45°,
  z-factor {HILLSHADE_Z_FACTOR}).
- Grid elevations: `src/data/sectorElevation.js` (40x40 cells sampled at cell
  centres from the same SRTM tile).

Rebuild with:
```bash
python scripts/build_sector_map.py --hgt /path/to/N11E076.hgt
```
"""
    out_path.write_text(text, encoding="utf-8")


def maybe_download_hgt(hgt_path: Path) -> Path:
    if hgt_path.exists():
        return hgt_path
    gz_path = hgt_path.with_suffix(".hgt.gz")
    if not gz_path.exists():
        gz_path.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {SRTM_URL} ...")
        urllib.request.urlretrieve(SRTM_URL, gz_path)
    print(f"Decompressing {gz_path} -> {hgt_path}")
    with gzip.open(gz_path, "rb") as src, open(hgt_path, "wb") as dst:
        while chunk := src.read(1024 * 1024):
            dst.write(chunk)
    return hgt_path


def maybe_extract_pmtiles(pmtiles_cli: str | None, out_path: Path) -> None:
    if out_path.exists() or not pmtiles_cli:
        return
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        pmtiles_cli,
        "extract",
        PMTILES_SOURCE,
        str(out_path),
        f"--bbox={PMTILES_BBOX}",
        "--minzoom=10",
        "--maxzoom=15",
    ]
    print("Running:", " ".join(cmd))
    subprocess.run(cmd, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--hgt",
        type=Path,
        default=Path("N11E076.hgt"),
        help="Path to NASA SRTM N11E076.hgt (downloaded if missing).",
    )
    parser.add_argument(
        "--out-hillshade",
        type=Path,
        default=Path("public/map/hillshade"),
        help="Output folder for hillshade PNG tiles.",
    )
    parser.add_argument(
        "--out-elevation",
        type=Path,
        default=Path("src/data/sectorElevation.js"),
        help="Output JS module with 40x40 SRTM elevations.",
    )
    parser.add_argument(
        "--pmtiles-cli",
        default=None,
        help="Optional path to pmtiles executable to build the PMTiles extract if missing.",
    )
    parser.add_argument(
        "--out-pmtiles",
        type=Path,
        default=Path("public/map/mudumalai-04.pmtiles"),
    )
    args = parser.parse_args()

    hgt = maybe_download_hgt(args.hgt)
    maybe_extract_pmtiles(args.pmtiles_cli, args.out_pmtiles)

    dem = SrtmTile(hgt)
    count = write_hillshade_tiles(dem, args.out_hillshade)
    write_elevation_module(dem, args.out_elevation)
    write_attribution(Path("public/map/ATTRIBUTION.md"))

    # Console check: sample range across the sector.
    lats = np.linspace(MIN_LAT, MAX_LAT, GRID_SIZE)
    lons = np.linspace(MIN_LON, MAX_LON, GRID_SIZE)
    sample = dem.sample(lats[:, None], lons[None, :])
    print(
        f"Wrote {count} hillshade tiles + {args.out_elevation}; "
        f"elevation range {sample.min():.1f}..{sample.max():.1f} m"
    )


if __name__ == "__main__":
    main()
