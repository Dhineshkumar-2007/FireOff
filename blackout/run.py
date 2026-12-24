"""python -m blackout.run  -> outputs/{report.json, predictions.csv, dashboard.html}. No network."""
import json, time
from pathlib import Path
import numpy as np, pandas as pd
from . import data, spread, forecast, ops

OUT = Path(__file__).parent / "outputs"

def main(seeds=60):
    OUT.mkdir(exist_ok=True); t0 = time.time()
    terr, wx, th, res = data.terrain(), data.weather_packets(), data.thermal(), data.resources()
    truth = pd.read_csv(data.ROOT / "calibration_truth.csv")
    model, m_spread = spread.train(data.transitions())
    wind = data.wind_series(wx, "CAL01")
    sim, m_cal = spread.calibrate(model, terr, wind, truth, data.IGNITION)
    print("spread", m_spread, m_cal)
    fc = forecast.Forecaster(sim, th, terr, wx)
    m_fc = forecast.evaluate(fc, truth)
    print(pd.DataFrame(m_fc).to_string(index=False))
    fc.fit(truth, [18, 30, 42, 54, 66])
    preds, maps = [], {}
    for r in pd.read_csv(data.ROOT / "checkpoints.csv").itertuples():
        if r.scenario_id == "CAL01": continue
        P, _ = fc.predict(r.scenario_id, r.cutoff_step)
        d = pd.DataFrame(P.round(4), columns=forecast.TARGETS)
        d.insert(0, "cell_id", [f"C{i:04d}" for i in range(data.CELLS)])
        d.insert(0, "cutoff_step", r.cutoff_step); d.insert(0, "scenario_id", r.scenario_id); preds.append(d)
        maps[f"{r.scenario_id} @ step {r.cutoff_step}"] = {"burn": np.round(P[:, 0] * 99).astype(int).tolist(),
                                                          "next": np.round(P[:, 3] * 99).astype(int).tolist()}
    pd.concat(preds).to_csv(OUT / "predictions.csv", index=False)
    evals, replays = {}, {}
    for sc in ("CAL01", "BLIND01", "BLIND02"):
        w = data.wind_series(wx, sc)
        runs = {s: [ops.run(sim, res, w, s, 500 + i) for i in range(seeds)] for s in ("baseline", "optimized")}
        runs["no_action"] = [ops.run(sim, res, w, "baseline", 500 + i, start=10**6) for i in range(seeds)]
        summary = {}
        for s, rs in runs.items():
            d = pd.DataFrame(rs)
            summary[s] = {"burned_ha_mean": d.burned_ha.mean(), "burned_ha_std": d.burned_ha.std(),
                          "travel_km_mean": d.travel_km.mean(), "line_cells_mean": d.line_cells.mean(),
                          "contained_runs": int(d.contained_min.notna().sum()),
                          "contained_min_mean": None if d.contained_min.isna().all() else d.contained_min.mean()}
        diff = np.array([b["burned_ha"] - o["burned_ha"] for b, o in zip(runs["baseline"], runs["optimized"])])
        summary["burned_reduction_vs_baseline_pct"] = 100 * diff.mean() / summary["baseline"]["burned_ha_mean"]
        se = diff.std(ddof=1) / np.sqrt(seeds)
        summary["ha_saved_95ci"] = [float(diff.mean() - 1.96 * se), float(diff.mean() + 1.96 * se)]
        summary["travel_change_pct"] = 100 * (summary["optimized"]["travel_km_mean"] / summary["baseline"]["travel_km_mean"] - 1)
        summary["optimized_wins"] = f"{int((diff > 0).sum())}/{seeds}"
        evals[sc] = summary; print(sc, json.dumps(summary, default=float))
        replays[sc] = {s: ops.run(sim, res, w, s, 500, record=True)[1] for s in ("baseline", "optimized")}
    report = {"data_quality": data.REPORT, "spread_model": m_spread, "calibration": m_cal,
              "forecast_temporal_holdout": m_fc, "containment": evals, "seeds": seeds,
              "runtime_s": time.time() - t0}
    (OUT / "report.json").write_text(json.dumps(report, indent=2, default=float))
    payload = {"replays": replays, "forecasts": maps, "eval": evals,
               "rock": (~terr.burnable).astype(int).tolist()}
    html = (Path(__file__).parent / "dashboard.html").read_text()
    (OUT / "dashboard.html").write_text(html.replace("/*DATA*/null", json.dumps(payload, default=float)))
    public = Path(__file__).parent.parent / "public"
    if public.is_dir():          # the React app reads this file (offline)
        (public / "mission01.json").write_text(json.dumps(payload, default=float, separators=(",", ":")))
    print("done", round(time.time() - t0), "s")

if __name__ == "__main__":
    main()
