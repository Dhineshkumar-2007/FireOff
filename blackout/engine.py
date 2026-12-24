"""Cached loading of data and calibrated models for scenarios, agents and sweeps."""
import json
from functools import lru_cache
from pathlib import Path
import numpy as np
from . import data, spread, rothermel

OUT = Path(__file__).parent / "outputs"

@lru_cache(1)
def base():
    terr, wx, res = data.terrain(), data.weather_packets(), data.resources()
    model, _ = spread.train(data.transitions())
    try:
        cal = json.loads((OUT / "report.json").read_text())["calibration"]
    except (OSError, KeyError):
        cal = {"rate_multiplier": 0.85, "burn_duration_steps": 6}
    return terr, wx, res, model, cal

def air(wx, scenario):
    d = wx[wx.scenario_id == scenario]
    return float(d.temp_c.median()), float(d.humidity_pct.median())

def make(kind="data_driven", scenario="CAL01", moisture_factor=1.0, rate=None):
    terr, wx, _, model, cal = base()
    terr = terr.assign(fuel_moisture=(terr.fuel_moisture * moisture_factor).clip(0, 1))
    if kind == "rothermel":
        t, rh = air(wx, scenario)
        return rothermel.Rothermel(terr, (t, rh), rate or 1.0, cal["burn_duration_steps"])
    return spread.Spread(model, terr, rate or cal["rate_multiplier"], cal["burn_duration_steps"])
