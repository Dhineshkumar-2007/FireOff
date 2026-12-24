"""python -m blackout.data_pipeline -> outputs/grid.csv and outputs/data_quality.json"""
import json
from pathlib import Path
import numpy as np, pandas as pd
from . import data

OUT = Path(__file__).parent / "outputs"

def build_grid():
    t = data.terrain()
    gy, gx = np.gradient(t.elevation.to_numpy().reshape(64, 64), data.CELL_M)
    return pd.DataFrame({"cell_id": [f"C{i:04d}" for i in range(4096)], "row": data.ROW, "col": data.COL,
                         "x_m": data.COL * 100, "y_m": data.ROW * 100, "elevation_m": t.elevation.round(1),
                         "slope_deg": np.degrees(np.arctan(np.hypot(gx, gy))).ravel().round(2),
                         "aspect_deg": (np.degrees(np.arctan2(-gx, -gy)) % 360).ravel().round(1),
                         "land_cover": t.land_cover, "fuel_density": t.fuel_density, "fuel_moisture": t.fuel_moisture,
                         "burnable": t.burnable})

if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    build_grid().to_csv(OUT / "grid.csv", index=False)
    data.weather_packets(); data.thermal(); data.transitions(); data.resources()
    (OUT / "data_quality.json").write_text(json.dumps(data.REPORT, indent=2))
    print(json.dumps(data.REPORT, indent=2))
