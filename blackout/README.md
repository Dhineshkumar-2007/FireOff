# Mission 01 competition pipeline

Run (offline): `pip install numpy pandas scipy scikit-learn pytest` then `python -m blackout.run`
Tests: `python -m pytest blackout/tests`
Outputs: `outputs/report.json`, `outputs/predictions.csv`, `outputs/dashboard.html` (open in any browser).

## Method
- **Cleaning** (`data.py`): duplicates removed, ft to m, km/h to m/s, pct to fraction, impossible values set missing. Counts in `report.json`.
- **Spread** (`spread.py`): per-neighbour ignition probability from fuel, moisture, slope, wind component and distance, learned from historical transitions (scenario-grouped holdout). Rate and burn duration calibrated on CAL01.
- **Forecast** (`forecast.py`): random forests estimate current state from packets with `available_step <= cutoff`; Monte Carlo spread gives 30/60 min new-fire probability.
- **Agents** (`ops.py`): risk (downwind candidate line), resource (free units, travel, capacity, cooldown), action (Hungarian assignment). Deterministic rules, no LLM.
- **Comparison**: baseline and optimized share seeds, weather, units and rules.

## Limitations
- The spread model is a data-driven stochastic cellular model with physical inputs. It is **not** Rothermel.
- Only one calibration scenario. The temporal holdout shares it, and calibration used all CAL01 checkpoints, so scores are optimistic.
- Choosing physics Monte Carlo over a forest for new-fire forecasts used that same holdout.
- Strategy parameters (line offset 2 cells, downwind weight 10) were tuned on CAL01 seeds 1000-1011; evaluation uses seeds 500+.
- Blind scenarios have no truth: their burned-area results are simulated using their weather.
- Assumptions: 5 min to treat a cell; a treated cell fully stops fire; no road or terrain cost on travel; dispatch starts at 60 min with perfect knowledge of the simulated fire.
- Optimized dispatch travels further than baseline, and most runs are not contained.
