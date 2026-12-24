# Mission 01 methods

**Flow:** datasets → cleaning and 64×64 grid → spread model → state estimate and forecast → risk, resource and action agents → officer approval → simulated execution → paired evaluation.

| Part | File | How |
|---|---|---|
| Preprocessing | `blackout/data.py`, `data_pipeline.py` | Duplicates, units, invalid values; `outputs/grid.csv`, `data_quality.json` |
| Data-driven spread | `spread.py` | Learned per-neighbour ignition probability; calibrated on CAL01 |
| Rothermel spread | `rothermel.py` | Anderson fuel models 1, 5, 10 for grass, shrub, forest; wind and slope as vectors; elliptical shape; 1-minute substeps; fireline intensity and flame length |
| Forecast | `forecast.py` | Forests on causal sensor features plus Monte Carlo spread |
| Agents | `agents.py`, `ops.py` | Fixed rules and Hungarian assignment (no LLM); one decision per plan |
| Scenarios | `scenario.py` | Saved inputs and model version in `outputs/history/` |
| Evaluation | `run.py`, `sweep.py` | Same seeds, weather and units for both strategies |

**Offline:** everything runs locally. The replay tab reads static JSON; scenarios and plans need the local FastAPI server.

**Run:** `python -m blackout.run`, `python -m blackout.sweep`, `uvicorn backend.app.main:app`, `npm run dev`.

**Improvement formula:** 100 × (baseline − optimized) / baseline.
