"""What-if runs with saved inputs (reproducible) using the same engines as the evaluation."""
import json, hashlib, time
import numpy as np
from . import data, ops, engine

HISTORY = engine.OUT / "history"
VERSION = "mission01-1.1"
DEFAULTS = dict(scenario="CAL01", ignition=data.IGNITION, engine="data_driven", wind_factor=1.0,
                wind_shift_deg=0.0, moisture_factor=1.0, reserve=0, seed=500, hours=12)

def run(**kw):
    p = {**DEFAULTS, **kw}
    terr, wx, res, _, _ = engine.base()
    if not (0 <= p["ignition"] < 4096) or not terr.burnable.iloc[p["ignition"]]:
        raise ValueError("ignition must be a burnable cell 0..4095")
    if p["scenario"] not in set(wx.scenario_id) or p["engine"] not in ("data_driven", "rothermel"):
        raise ValueError("unknown scenario or engine")
    wind = data.wind_series(wx, p["scenario"]) * p["wind_factor"]
    a = np.radians(p["wind_shift_deg"])          # clockwise compass shift
    wind = wind @ np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    sim = engine.make(p["engine"], p["scenario"], p["moisture_factor"])
    steps = int(np.clip(p["hours"] * 6, 1, 72))
    results, frames = {}, {}
    for s in ("baseline", "optimized"):
        t0 = time.perf_counter()
        out, fr = ops.run(sim, res, wind, s, p["seed"], record=True, ignition=p["ignition"], reserve=p["reserve"])
        fr = fr[:steps]
        out["burned_ha"] = sum(c != "0" and c != "3" for c in fr[-1]["s"])
        out["runtime_s"] = round(time.perf_counter() - t0, 2)
        arrival = [-1] * 4096
        for k, f in enumerate(fr):
            for i, c in enumerate(f["s"]):
                if c in "12" and arrival[i] < 0:
                    arrival[i] = (k + 1) * 10
        results[s], frames[s] = out, fr
        results[s]["arrival_min"] = arrival
    record = {"id": hashlib.sha1(json.dumps(p, sort_keys=True).encode()).hexdigest()[:10],
              "model_version": VERSION, "inputs": p, "grid": {"size": 64, "cell_m": 100, "step_min": 10},
              "results": results, "note": "Travel and line totals cover the full 12 h run."}
    if p["engine"] == "rothermel":
        _, _, _, inten, flame = sim.fields(wind[0])
        record["fire_behaviour"] = {"max_intensity_kw_m": float(inten.max()), "max_flame_m": float(flame.max())}
    HISTORY.mkdir(parents=True, exist_ok=True)
    (HISTORY / f"{record['id']}.json").write_text(json.dumps(record, default=float))
    return {**record, "frames": frames}
