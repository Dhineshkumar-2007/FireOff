# Mudumalai-04 offline GIS map data

Sector bbox: `76.4564..76.4931 E`, `11.601..11.637 N` (~4 km x 4 km),
inside Mudumalai National Park, Nilgiris district, Tamil Nadu (about 33 km
north-west of Ooty town). The sector does not cover Ooty town.

## Satellite imagery (primary background)

- Tiles: `public/map/satellite/{z}/{x}/{y}.jpg`.
  - z11-z14 cover the sector plus a 0.100 degree
    margin so a pitched, rotated 3D camera never sees missing imagery.
  - z15-z16 cover the sector plus a 0.015 degree
    close-up margin for near-field 3D and high-zoom detail.
- Source: Esri World Imagery (`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`).
- Attribution: Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community.
- These are real retrieved imagery tiles (not synthetic or procedural terrain).

## Elevation, 3D terrain and hillshade (real DEM)

- Source: NASA SRTM 1-arcsecond tile `N11E076` (https://s3.amazonaws.com/elevation-tiles-prod/skadi/N11/N11E076.hgt.gz, public domain).
- Terrain DEM tiles: `public/map/terrain/{z}/{x}/{y}.png` (z11-z14,
  sector plus a 0.100 degree 3D horizon margin), MapLibre Terrarium encoding
  generated from the SRTM tile and quantised to 1 m (B=0) for compact lossless
  PNGs. z14 is ~9.4 m/px, already ~3x oversampled from SRTM's
  ~30 m grid, so no higher zooms are needed.
- Hillshade tiles: `public/map/hillshade/{z}/{x}/{y}.png` (z11-z14,
  same 0.100 degree margin), neutral-alpha hillshade (azimuth
  315 degrees, altitude 45 degrees, z-factor
  1.4, 16 alpha levels) generated from the same
  SRTM tile.
- Contours: `public/map/sector-contours.geojson`, 20 m interval marching-squares
  lines over the SRTM 1-arcsecond grid.
- Grid elevations: `src/data/sectorElevation.js` (40x40 cells sampled at cell
  centres from the same SRTM tile; used for the 100 m simulation mesh).

## Vector basemap (roads, rivers, boundaries, land cover)

- File: `public/map/mudumalai-04.pmtiles`
- Source: Protomaps daily build `https://build.protomaps.com/20261222.pmtiles` (OpenStreetMap data,
  (c) OpenStreetMap contributors, ODbL 1.0; Natural Earth, public domain).
- Extract command:
  `pmtiles extract https://build.protomaps.com/20261222.pmtiles public/map/mudumalai-04.pmtiles --bbox=76.4564,11.601,76.4931,11.637 --minzoom=10 --maxzoom=15`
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
