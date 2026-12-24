# VanRakshak Edge — Offline Tactical Ranger Co-Pilot (Ooty Hacks Mission 01)

An offline-first Progressive Web App (PWA) that turns Forest Survey of India (FSI) SMS alerts into live, terrain-aware fire spread projections and hands-free safe escape routes in the Nilgiris.

## Mission 01 (competition datasets, 64×64 grid)
```bash
pip install -r requirements.txt
python -m blackout.run      # rebuilds forecasts, evaluation and public/mission01.json
npm install && npm run dev  # open the "Mission 01" tab
```
Method and limitations: `blackout/README.md`. The Mudumalai-04 views are a separate 40×40 field demo and do not use the competition data.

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

## 3-Person Work Split
- **Member 1 (Terrain & Physics):** `src/data/nilgiriGrid.js`, `src/engine/firePhysics.js`
- **Member 2 (Safe Routing & Alerts):** `src/engine/safeRouter.js`, `src/utils/smsParser.js`, `src/utils/alerts.js`
- **Member 3 (Offline PWA & Tactical UI):** `vite.config.js`, `src/App.jsx`, `src/components/TacticalMap.jsx`, `src/components/GlanceHud.jsx`, `src/components/DemoControls.jsx`
