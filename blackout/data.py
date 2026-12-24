"""Cleaning and grid alignment. cell_id Crrcc <=> index = row*64+col, row = y/100, col = x/100."""
from pathlib import Path
import numpy as np, pandas as pd

ROOT = Path(__file__).parent / "datasets"
N, CELLS, CELL_M, STEP_MIN, STEPS = 64, 4096, 100.0, 10, 72
ROW, COL = np.divmod(np.arange(CELLS), N)
IGNITION = 2015
REPORT: dict = {}

def _read(name):
    d = pd.read_csv(ROOT / f"{name}.csv")
    n = len(d); d = d.drop_duplicates()
    REPORT[name] = {"rows": n, "duplicates_removed": n - len(d)}
    return d.copy()

def _bound(d, name, col, lo, hi):
    bad = d[col].notna() & ~d[col].between(lo, hi)
    REPORT[name][f"invalid_{col}"] = int(bad.sum()); REPORT[name][f"missing_{col}"] = int(d[col].isna().sum())
    d.loc[bad, col] = np.nan

def cell_index(ids):
    return ids.str[1:].astype(int).to_numpy()

def terrain():
    d = _read("core_reference/terrain"); k = "core_reference/terrain"
    ft = d.elevation_unit == "ft"; d.loc[ft, "elevation"] *= 0.3048
    REPORT[k]["feet_converted"] = int(ft.sum())
    _bound(d, k, "elevation", 0, 4000); _bound(d, k, "fuel_density", 0, 1); _bound(d, k, "fuel_moisture", 0, 1)
    d["i"] = cell_index(d.cell_id)
    d = d.drop_duplicates("i").set_index("i").reindex(range(CELLS))
    for c in ("elevation", "fuel_density", "fuel_moisture"):
        d[c] = d[c].fillna(d.groupby("land_cover")[c].transform("median")).fillna(d[c].median())
    d["burnable"] = d.land_cover != "rock"
    return d

def _wind(d, name):
    d.loc[d.speed_unit == "km/h", "wind_speed"] /= 3.6
    _bound(d, name, "wind_speed", 0, 40); _bound(d, name, "wind_from_deg", 0, 360)
    _bound(d, name, "temp_c", -10, 55); _bound(d, name, "humidity_pct", 0, 100)
    r = np.radians(d.wind_from_deg)           # direction the wind blows TOWARD
    d["u"], d["v"] = -d.wind_speed * np.sin(r), -d.wind_speed * np.cos(r)
    return d

def weather_packets():
    d = _wind(_read("weather_packets"), "weather_packets")
    return d.drop_duplicates("packet_id")

def wind_series(packets, scenario, cutoff=None, steps=STEPS + 13):
    """Grid-mean (u east, v north) in m/s per step. With a cutoff, only packets already
    available are used and the last value persists (no future leakage)."""
    d = packets[packets.scenario_id == scenario]
    if cutoff is not None:
        d = d[(d.available_step <= cutoff) & (d.event_step <= cutoff)]
    s = d.groupby("event_step")[["u", "v"]].median().reindex(range(steps))
    return s.interpolate(limit_area="inside").ffill().bfill().to_numpy()

def thermal():
    d = _read("thermal_packets"); k = "thermal_packets"
    d = d.drop_duplicates("packet_id")
    d["value"] = np.where(d.thermal_unit == "pct", d.thermal_value / 100, d.thermal_value)
    _bound(d, k, "value", 0, 1)
    d = d.dropna(subset=["value"]).copy(); d["i"] = cell_index(d.cell_id)
    d["quality_hint"] = d.quality_hint.clip(0.05, 1)
    return d

def transitions():
    d = _read("core_reference/historical_transitions"); k = "core_reference/historical_transitions"
    _bound(d, k, "moisture", 0, 1)
    d["moisture"] = d.moisture.fillna(d.moisture.median())
    return d

def resources():
    d = _read("core_reference/resources")
    d["i"] = d.start_cell.str[1:].astype(int)
    return d
