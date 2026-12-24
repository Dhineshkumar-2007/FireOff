# Limitations (say these out loud)

- Optimized dispatch burns **more** than baseline for one of four ignition points, with 4 of 6 units held back, and under the Rothermel model. It travels further and rarely contains the fire.
- Rothermel uses reference fuel models, a provisional land-cover mapping and assumed live moisture (90%). Dead moisture comes from weather, scaled by the dataset cell value. It needed a ×5 rate factor and fits CAL01 worse (21% area error, against 9% for the data-driven model).
- Rothermel flame and intensity values are uncalibrated.
- One calibration scenario; forecast scores are optimistic. Blind scenarios have no truth.
- Stress cases use 8 paired seeds (Rothermel is deterministic, 1 run), so small differences are noise.
- No ignition-probability model: the datasets have no occurrence history. The vulnerability map is burn frequency under random ignitions.
- A treated cell fully stops fire; 5 minutes per cell; no terrain or road cost on travel.
- Rainfall is not in the datasets and is not modelled.
- Competition grid coordinates are local metres with no geographic reference, so no basemap is overlaid.
