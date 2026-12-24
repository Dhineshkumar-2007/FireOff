#!/usr/bin/env python3
"""Build the offline 2.5D GIS assets for the Mudumalai-04 sector.

Outputs (committed so the PWA renders real geography offline):
  * public/map/satellite/{z}/{x}/{y}.jpg      Esri World Imagery raster tiles
  * public/map/hillshade/{z}/{x}/{y}.png      SRTM 1" hillshade (neutral alpha)
  * public/map/terrain/{z}/{x}/{y}.png        SRTM 1" Terrarium DEM tiles
  * public/map/sector-contours.geojson        SRTM 1" contour lines (20 m)
  * public/map/ATTRIBUTION.md                 data sources and licences

DEM comes from NASA SRTM 1-arcsecond tile N11E076 (public domain) and is
downloaded to the system temp cache when --hgt is omitted. Satellite tiles are
real Esri World Imagery tiles for the sector plus a small camera margin; no
procedural imagery is generated here.

Usage:
  python scripts/build_gis_assets.py
  python scripts/build_gis_assets.py --skip-satellite --hgt path/to/N11E076.hgt
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_sector_map import (  # noqa: E402
    MAX_LAT,
    MAX_LON,
    MIN_LAT,
    MIN_LON,
    SRTM_URL,
    SrtmTile,
    lonlat_to_tile,
    maybe_download_hgt,
    tile_to_lat,
    tile_to_lon,
)

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_MAP = ROOT / "public" / "map"

# Camera margin around the 4 km x 4 km sector (~1.3 km each side) so a slightly
# tilted / rotated camera never reveals missing imagery or terrain at the edge.
PAD_LAT = 0.012
PAD_LON = 0.012
PAD_MIN_LAT = MIN_LAT - PAD_LAT
PAD_MAX_LAT = MAX_LAT + PAD_LAT
PAD_MIN_LON = MIN_LON - PAD_LON
PAD_MAX_LON = MAX_LON + PAD_LON

SATELLITE_MIN_ZOOM = 11
SATELLITE_MAX_ZOOM = 16
TERRAIN_MIN_ZOOM = 11
TERRAIN_MAX_ZOOM = 15
HILLSHADE_MIN_ZOOM = 11
HILLSHADE_MAX_ZOOM = 16

HILLSHADE_AZIMUTH_DEG = 315.0
HILLSHADE_ALTITUDE_DEG = 45.0
HILLSHADE_Z_FACTOR = 1.4

SATELLITE_URL = (
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
)
SATELLITE_ATTRIBUTION = (
    "Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community"
)
USER_AGENT = "FireOff-GIS-AssetBuilder/1.0 (offline sector map build)"

CONTOUR_INTERVAL_M = 20.0


def tile_range(min_lat: float, max_lat: float, min_lon: float, max_lon: float, zoom: int):
    x0, y0 = lonlat_to_tile(max_lat, min_lon, zoom)
    x1, y1 = lonlat_to_tile(min_lat, max_lon, zoom)
    return range(x0, x1 + 1), range(y0, y1 + 1)


def download_satellite_tiles(out_dir: Path) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    downloaded = 0
    skipped = 0
    failures: list[str] = []
    for zoom in range(SATELLITE_MIN_ZOOM, SATELLITE_MAX_ZOOM + 1):
        xs, ys = tile_range(PAD_MIN_LAT, PAD_MAX_LAT, PAD_MIN_LON, PAD_MAX_LON, zoom)
        for x in xs:
            for y in ys:
                dest = out_dir / str(zoom) / str(x) / f"{y}.jpg"
                if dest.exists() and dest.stat().st_size > 200:
                    skipped += 1
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                url = SATELLITE_URL.format(z=zoom, x=x, y=y)
                data = None
                for attempt in range(3):
                    try:
                        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
                        with urllib.request.urlopen(req, timeout=30) as response:
                            data = response.read()
                        if data and data[:2] == b"\xff\xd8":
                            break
                        data = None
                    except (urllib.error.URLError, TimeoutError, OSError) as exc:
                        print(f"  retry {attempt + 1} {url}: {exc}")
                        time.sleep(0.8 * (attempt + 1))
                if data is None:
                    failures.append(f"{zoom}/{x}/{y}")
                    continue
                dest.write_bytes(data)
                downloaded += 1
                time.sleep(0.02)
        print(f"satellite z{zoom}: downloaded {downloaded}, cached {skipped}")
    if failures:
        raise RuntimeError(f"{len(failures)} satellite tiles failed: {failures[:8]}")
    return downloaded


def sector_slice(dem: SrtmTile, min_lat: float, max_lat: float, min_lon: float, max_lon: float, zoom: int, x: int, y: int, size: int = 256):
    px = (np.arange(size) + 0.5) / size
    lon_grid = np.broadcast_to(tile_to_lon(x + px[None, :], zoom), (size, size))
    lat_grid = np.broadcast_to(tile_to_lat(y + px[:, None], zoom), (size, size))
    inside = (
        (lat_grid >= min_lat)
        & (lat_grid <= max_lat)
        & (lon_grid >= min_lon)
        & (lon_grid <= max_lon)
    )
    z = dem.sample(lat_grid, lon_grid)
    return lat_grid, lon_grid, z, inside


def render_hillshade_tile(dem: SrtmTile, zoom: int, x: int, y: int) -> Image.Image:
    size = 256
    lat_grid, lon_grid, _, inside = sector_slice(
        dem, PAD_MIN_LAT, PAD_MAX_LAT, PAD_MIN_LON, PAD_MAX_LON, zoom, x, y, size
    )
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
    aspect = np.arctan2(-dzdx, -dzdy)
    zenith = math.radians(90.0 - HILLSHADE_ALTITUDE_DEG)
    azimuth = math.radians(HILLSHADE_AZIMUTH_DEG)
    shade = np.cos(zenith) * np.cos(slope) + np.sin(zenith) * np.sin(slope) * np.cos(azimuth - aspect)
    delta = shade - math.cos(zenith)

    rgba = np.zeros((size, size, 4), dtype=np.uint8)
    shadow = delta < 0
    highlight = delta > 0
    shadow_alpha = np.clip(-delta * 1.55, 0.0, 0.58)
    highlight_alpha = np.clip(delta * 1.15, 0.0, 0.30)
    # Neutral black/white shading overlays real satellite imagery naturally.
    rgba[..., 0] = np.where(shadow, 2, 255)
    rgba[..., 1] = np.where(shadow, 4, 255)
    rgba[..., 2] = np.where(shadow, 6, 250)
    alpha = np.where(shadow, shadow_alpha, np.where(highlight, highlight_alpha, 0.0))
    rgba[..., 3] = np.where(inside, np.clip(alpha * 255.0, 0, 255), 0).astype(np.uint8)
    return Image.fromarray(rgba, mode="RGBA")


def write_hillshade_tiles(dem: SrtmTile, out_dir: Path) -> int:
    if out_dir.exists():
        for old in out_dir.rglob("*.png"):
            old.unlink()
    written = 0
    for zoom in range(HILLSHADE_MIN_ZOOM, HILLSHADE_MAX_ZOOM + 1):
        xs, ys = tile_range(PAD_MIN_LAT, PAD_MAX_LAT, PAD_MIN_LON, PAD_MAX_LON, zoom)
        for x in xs:
            for y in ys:
                tile = render_hillshade_tile(dem, zoom, x, y)
                if int(np.asarray(tile)[..., 3].max()) == 0:
                    continue
                tile_dir = out_dir / str(zoom) / str(x)
                tile_dir.mkdir(parents=True, exist_ok=True)
                tile.save(tile_dir / f"{y}.png", optimize=True)
                written += 1
    return written


def encode_terrarium(elev: np.ndarray) -> np.ndarray:
    """MapLibre 'terrarium' encoding: elevation = R*256 + G + B/256 - 32768."""
    total = np.clip(elev + 32768.0, 0.0, 65536.0 - 1.0 / 256.0)
    whole = np.floor(total)
    r = (np.floor(whole / 256.0)).astype(np.uint16)
    g = (whole % 256.0).astype(np.uint16)
    b = (np.round((total - whole) * 256.0)).astype(np.uint16)
    carry = b >= 256
    b = np.where(carry, 0, b)
    g = np.where(carry, (g + 1) % 256, g)
    r = np.where(carry & (g == 0), r + 1, r)
    # Guard against carry overflow at the top of the range.
    r = np.clip(r, 0, 255)
    rgb = np.stack([r, g, b], axis=-1).astype(np.uint8)
    return rgb


def write_terrain_tiles(dem: SrtmTile, out_dir: Path) -> int:
    if out_dir.exists():
        for old in out_dir.rglob("*.png"):
            old.unlink()
    written = 0
    for zoom in range(TERRAIN_MIN_ZOOM, TERRAIN_MAX_ZOOM + 1):
        xs, ys = tile_range(PAD_MIN_LAT, PAD_MAX_LAT, PAD_MIN_LON, PAD_MAX_LON, zoom)
        for x in xs:
            for y in ys:
                _, _, z, inside = sector_slice(
                    dem, PAD_MIN_LAT, PAD_MAX_LAT, PAD_MIN_LON, PAD_MAX_LON, zoom, x, y
                )
                rgb = encode_terrarium(z)
                # Outside the padded bounds keep valid flat terrain (encoded 0 m)
                # so the mesh never spikes; MapLibre source bounds hides it.
                outside = encode_terrarium(np.zeros_like(z))
                rgb = np.where(inside[..., None], rgb, outside)
                tile = Image.fromarray(rgb, mode="RGB")
                tile_dir = out_dir / str(zoom) / str(x)
                tile_dir.mkdir(parents=True, exist_ok=True)
                tile.save(tile_dir / f"{y}.png", optimize=True)
                written += 1
    return written


def build_contours(dem: SrtmTile) -> tuple[dict, float, float]:
    """Marching-squares contours over the sector from the SRTM 1" DEM."""
    rows = int(round((MAX_LAT - MIN_LAT) * 3600)) + 1
    cols = int(round((MAX_LON - MIN_LON) * 3600)) + 1
    lats = np.linspace(MAX_LAT, MIN_LAT, rows)
    lons = np.linspace(MIN_LON, MAX_LON, cols)
    elev = dem.sample(lats[:, None], np.broadcast_to(lons[None, :], (rows, cols)))
    e_min = float(elev.min())
    e_max = float(elev.max())
    start = math.ceil(e_min / CONTOUR_INTERVAL_M) * CONTOUR_INTERVAL_M
    end = math.floor(e_max / CONTOUR_INTERVAL_M) * CONTOUR_INTERVAL_M
    levels = [float(level) for level in np.arange(start, end + 0.001, CONTOUR_INTERVAL_M)]

    features = []
    for level in levels:
        segments: list[list[list[float]]] = []
        for i in range(rows - 1):
            for j in range(cols - 1):
                z00 = elev[i, j]
                z01 = elev[i, j + 1]
                z11 = elev[i + 1, j + 1]
                z10 = elev[i + 1, j]
                above = [z00 >= level, z01 >= level, z11 >= level, z10 >= level]
                if all(above) or not any(above):
                    continue
                corners = [
                    (lats[i], lons[j], z00),
                    (lats[i], lons[j + 1], z01),
                    (lats[i + 1], lons[j + 1], z11),
                    (lats[i + 1], lons[j], z10),
                ]
                crossings: list[tuple[float, float]] = []
                for k in range(4):
                    a = corners[k]
                    b = corners[(k + 1) % 4]
                    da = a[2] - level
                    db = b[2] - level
                    if (da < 0) != (db < 0):
                        t = da / (da - db) if da != db else 0.5
                        lat = a[0] + (b[0] - a[0]) * t
                        lon = a[1] + (b[1] - a[1]) * t
                        crossings.append((lon, lat))
                for k in range(0, len(crossings) - 1, 2):
                    p = crossings[k]
                    q = crossings[k + 1]
                    if abs(p[0] - q[0]) + abs(p[1] - q[1]) < 1e-12:
                        continue
                    segments.append(
                        [
                            [round(p[0], 6), round(p[1], 6)],
                            [round(q[0], 6), round(q[1], 6)],
                        ]
                    )
        if segments:
            features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "elevation_m": round(level, 1),
                        "index": bool(abs(level % 100.0) < 1e-6),
                        "source": "NASA SRTM 1-arcsecond N11E076",
                    },
                    "geometry": {"type": "MultiLineString", "coordinates": segments},
                }
            )
    return {"type": "FeatureCollection", "features": features}, e_min, e_max


def write_contours(dem: SrtmTile, out_path: Path) -> tuple[int, float, float]:
    collection, e_min, e_max = build_contours(dem)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(collection, separators=(",", ":")), encoding="utf-8")
    return len(collection["features"]), e_min, e_max


def write_attribution(out_path: Path) -> None:
    text = f"""# Mudumalai-04 offline GIS map data

Sector bbox: `{MIN_LON}..{MAX_LON} E`, `{MIN_LAT}..{MAX_LAT} N` (~4 km x 4 km),
inside Mudumalai National Park, Nilgiris district, Tamil Nadu (about 33 km
north-west of Ooty town). The sector does not cover Ooty town.

## Satellite imagery (primary background)

- Tiles: `public/map/satellite/{{z}}/{{x}}/{{y}}.jpg` (z{SATELLITE_MIN_ZOOM}-z{SATELLITE_MAX_ZOOM}), covering
  the sector plus a {PAD_LAT:.3f} degree camera margin.
- Source: Esri World Imagery (`{SATELLITE_URL}`).
- Attribution: {SATELLITE_ATTRIBUTION}.
- These are real retrieved imagery tiles (not synthetic or procedural terrain).

## Elevation, 3D terrain and hillshade (real DEM)

- Source: NASA SRTM 1-arcsecond tile `N11E076` ({SRTM_URL}, public domain).
- Terrain DEM tiles: `public/map/terrain/{{z}}/{{x}}/{{y}}.png` (z{TERRAIN_MIN_ZOOM}-z{TERRAIN_MAX_ZOOM}),
  MapLibre Terrarium encoding generated from the SRTM tile by
  `scripts/build_gis_assets.py`.
- Hillshade tiles: `public/map/hillshade/{{z}}/{{x}}/{{y}}.png` (z{HILLSHADE_MIN_ZOOM}-z{HILLSHADE_MAX_ZOOM}),
  neutral-alpha hillshade (azimuth {HILLSHADE_AZIMUTH_DEG:.0f} degrees, altitude {HILLSHADE_ALTITUDE_DEG:.0f} degrees,
  z-factor {HILLSHADE_Z_FACTOR}) generated from the same SRTM tile.
- Contours: `public/map/sector-contours.geojson`, {CONTOUR_INTERVAL_M:.0f} m interval marching-squares
  lines over the SRTM 1-arcsecond grid.
- Grid elevations: `src/data/sectorElevation.js` (40x40 cells sampled at cell
  centres from the same SRTM tile; used for the 100 m simulation mesh).

## Vector basemap (roads, rivers, boundaries, land cover)

- File: `public/map/mudumalai-04.pmtiles`
- Source: Protomaps daily build `https://build.protomaps.com/20261222.pmtiles` (OpenStreetMap data,
  (c) OpenStreetMap contributors, ODbL 1.0; Natural Earth, public domain).
- Extract command:
  `pmtiles extract https://build.protomaps.com/20261222.pmtiles public/map/mudumalai-04.pmtiles --bbox={MIN_LON},{MIN_LAT},{MAX_LON},{MAX_LAT} --minzoom=10 --maxzoom=15`
- Attribution shown in the map UI: (c) OpenStreetMap contributors (ODbL), Protomaps.

## Provenance separation in the UI

- Satellite imagery and SRTM DEM hillshade/contours are real geographic data.
- Fuel classes (`src/data/nilgiriGrid.js`) are a MODELLED scenario layer.
- Fire perimeters and progression are SIMULATED by the Python backend
  (`POST /api/simulation/run`); observed incidents are displayed separately.

Rebuild with:
```bash
python scripts/build_gis_assets.py
```
"""
    out_path.write_text(text, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--hgt",
        type=Path,
        default=None,
        help="Path to NASA SRTM N11E076.hgt (downloaded to temp cache if omitted).",
    )
    parser.add_argument("--skip-satellite", action="store_true", help="Skip satellite tile download.")
    parser.add_argument("--skip-dem", action="store_true", help="Skip hillshade/terrain/contour rebuild.")
    parser.add_argument("--satellite-only", action="store_true", help="Only fetch satellite tiles.")
    args = parser.parse_args()

    if not args.skip_satellite:
        print("Fetching real Esri World Imagery tiles ...")
        count = download_satellite_tiles(PUBLIC_MAP / "satellite")
        print(f"Satellite tiles downloaded: {count}")

    if args.satellite_only or args.skip_dem:
        if not args.skip_dem:
            return
    hgt_path = args.hgt
    if hgt_path is None:
        cache_dir = Path(tempfile.gettempdir()) / "fireoff-gis-cache"
        hgt_path = cache_dir / "N11E076.hgt"
    hgt_path = maybe_download_hgt(hgt_path)
    dem = SrtmTile(hgt_path)

    hs_count = write_hillshade_tiles(dem, PUBLIC_MAP / "hillshade")
    terrain_count = write_terrain_tiles(dem, PUBLIC_MAP / "terrain")
    contour_count, e_min, e_max = write_contours(dem, PUBLIC_MAP / "sector-contours.geojson")
    write_attribution(PUBLIC_MAP / "ATTRIBUTION.md")
    print(
        f"Hillshade tiles: {hs_count}, DEM tiles: {terrain_count}, "
        f"contour levels: {contour_count}, sector elevation {e_min:.1f}..{e_max:.1f} m"
    )


if __name__ == "__main__":
    main()
