# Fire OFF — Offline Tactical Ranger Co-Pilot (Ooty Hacks Mission 01)

An offline-first Progressive Web App (PWA) that turns Forest Survey of India (FSI) SMS alerts into live, terrain-aware fire spread projections and hands-free safe escape routes in the Nilgiris.

## Quick Start
```bash
npm install
npm run dev
```

## Build & Test Offline (Airplane Mode)
```bash
npm run build
npm run preview
```
Open the preview URL on your browser/phone, let it load once, then turn on **Airplane Mode** and refresh.

## Offline 2D / 3D terrain map data

The tactical map renders **real local geographic data** with MapLibre GL:
- Esri World Imagery satellite tiles (`public/map/satellite/`, z11-z16): z11-14 cover a wide 3D horizon margin, z15-16 add close-up detail around the sector.
- NASA SRTM 1-arcsecond Terrarium DEM tiles (`public/map/terrain/`, z11-z14, 1 m quantised) used for true 3D terrain (`2D` / `3D` toggle on the map).
- SRTM neutral hillshade (`public/map/hillshade/`, z11-z14) and 20 m contour lines (`public/map/sector-contours.geojson`).
- The 40x40 fuel/elevation physics mesh still uses `src/data/sectorElevation.js` sampled from the same SRTM tile.

All map assets are precached by the PWA service worker, so both the 2D satellite plan view and the pitched 3D terrain view work offline with zero external tile requests. Sources and licences are documented in `public/map/ATTRIBUTION.md`; rebuild with `python scripts/build_gis_assets.py`.

## 3-Person Work Split
- **Member 1 (Terrain & Physics):** `src/data/nilgiriGrid.js`, `src/engine/firePhysics.js`
- **Member 2 (Safe Routing & Alerts):** `src/engine/safeRouter.js`, `src/utils/smsParser.js`, `src/utils/alerts.js`
- **Member 3 (Offline PWA & Tactical UI):** `vite.config.js`, `src/App.jsx`, `src/components/TacticalMap.jsx`, `src/components/GlanceHud.jsx`, `src/components/DemoControls.jsx`
