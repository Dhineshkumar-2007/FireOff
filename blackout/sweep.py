"""python -m blackout.sweep -> outputs/sweep.json : stress test across conditions and both fire models,
Rothermel calibration on CAL01, and a vulnerability (burn probability) map."""
import json, time
import numpy as np, pandas as pd
from . import data, ops, engine, spread

def rothermel_calibration(wx, wind, truth):
    target = truth.groupby("cutoff_step")[["affected_now"]].sum().affected_now
    best = None
    for rate in (0.1, 0.2, 0.35, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0, 6.0, 8.0):
        sim = engine.make("rothermel", "CAL01", rate=rate); a = spread.ignite(data.IGNITION, 1); err = 0
        for t in range(1, 67):
            a = sim.step(a, wind[t - 1])
            if t in target.index:
                err += abs((a != 0).sum() - target[t]) / target[t] / len(target)
        if best is None or err < best[0]:
            best = (float(err), rate)
    return {"rate_multiplier": best[1], "mean_relative_error_affected_area": best[0]}

def main(seeds=8):
    terr, wx, res, _, _ = engine.base()
    wind = data.wind_series(wx, "CAL01")
    cal = rothermel_calibration(wx, wind, pd.read_csv(data.ROOT / "calibration_truth.csv"))
    print("rothermel", cal)
    rot90 = wind @ np.array([[0, -1], [1, 0]])
    ign = [data.IGNITION] + [int(i) for i in np.random.default_rng(3).choice(
        np.where(terr.burnable & (data.ROW.clip(12, 51) == data.ROW) & (data.COL.clip(12, 51) == data.COL))[0], 3, replace=False)]
    cases = {f"ignition C{i:04d}": dict(ignition=i) for i in ign}
    cases.update({"calm wind x0.5": dict(wf=0.5), "strong wind x1.5": dict(wf=1.5), "wind turned 90 deg": dict(w=rot90),
                  "dry fuel x0.6": dict(mf=0.6), "wet fuel x1.4": dict(mf=1.4), "2 units reserved": dict(reserve=2),
                  "4 units reserved": dict(reserve=4), "Rothermel fire model": dict(kind="rothermel")})
    rows = []
    for name, c in cases.items():
        kind = c.get("kind", "data_driven")
        sim = engine.make(kind, "CAL01", c.get("mf", 1.0), rate=cal["rate_multiplier"] if kind == "rothermel" else None)
        w = c.get("w", wind) * c.get("wf", 1.0); n = 1 if kind == "rothermel" else seeds
        r = {}
        for s in ("baseline", "optimized"):
            t0 = time.perf_counter()
            r[s] = pd.DataFrame([ops.run(sim, res, w, s, 900 + k, ignition=c.get("ignition", data.IGNITION),
                                         reserve=c.get("reserve", 0)) for k in range(n)])
            r[s + "_rt"] = (time.perf_counter() - t0) / n
        b, o = r["baseline"], r["optimized"]
        rows.append({"case": name, "runs": n, "baseline_ha": b.burned_ha.mean(), "optimized_ha": o.burned_ha.mean(),
                     "area_reduction_pct": 100 * (1 - o.burned_ha.mean() / max(b.burned_ha.mean(), 1)),
                     "baseline_km": b.travel_km.mean(), "optimized_km": o.travel_km.mean(),
                     "optimized_utilization_pct": o.utilization_pct.mean(), "units_used": o.units_used.mean(),
                     "contained_baseline": int(b.contained_min.notna().sum()), "contained_optimized": int(o.contained_min.notna().sum()),
                     "optimized_runtime_s": r["optimized_rt"]})
        print(f"{name:24s} base {rows[-1]['baseline_ha']:7.0f}  opt {rows[-1]['optimized_ha']:7.0f}  {rows[-1]['area_reduction_pct']:6.1f}%", flush=True)
    # vulnerability: how often each cell burns over random ignitions (not an ignition probability)
    sim = engine.make(); rng = np.random.default_rng(5)
    a = np.zeros((200, 4096), np.int16)
    a[np.arange(200), rng.choice(np.where(terr.burnable)[0], 200)] = 1
    for t in range(18):
        a = sim.step(a, wind[t], rng)
    out = {"rothermel_calibration": cal, "cases": rows, "vulnerability": (a != 0).mean(0).round(3).tolist()}
    (engine.OUT / "sweep.json").write_text(json.dumps(out, default=float))
    public = engine.OUT.parent.parent / "public"
    if public.is_dir():
        (public / "mission01_sweep.json").write_text(json.dumps(out, default=float))

if __name__ == "__main__":
    main()
