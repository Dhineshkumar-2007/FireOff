"""Checkpoint forecasting from causal (already-available) sensor packets."""
import numpy as np
from scipy.ndimage import uniform_filter, distance_transform_edt
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import average_precision_score, brier_score_loss, f1_score, precision_score, recall_score, roc_auc_score, confusion_matrix
from .data import N, CELLS, ROW, COL, IGNITION, wind_series
from .spread import ignite

TARGETS = ["burning_now", "affected_now", "new_affected_3", "new_affected_6"]

def _smooth(v, size):
    return uniform_filter(v.reshape(N, N), size, mode="constant").ravel()

def obs_features(th, terr, scenario, k):
    d = th[(th.scenario_id == scenario) & (th.available_step <= k) & (th.event_step <= k)]
    cols = []
    for window in (3, 12, 999):
        w = d[d.event_step > k - window]
        num = np.bincount(w.i, w.value * w.quality_hint, CELLS)
        den = np.bincount(w.i, w.quality_hint, CELLS)
        peak = np.zeros(CELLS); np.maximum.at(peak, w.i.to_numpy(), w.value.to_numpy())
        cols += [num / np.maximum(den, 1e-9), den, peak]
        for size in (3, 7):
            cols.append(_smooth(num, size) / np.maximum(_smooth(den, size), 1e-9))
    hot = np.bincount(d.i, (d.value > 0.6) * d.quality_hint, CELLS)
    cols += [hot, _smooth(hot, 3), _smooth(hot, 7)]
    cols += [np.hypot(ROW - ROW[IGNITION], COL - COL[IGNITION]), np.full(CELLS, k), ROW, COL,
             terr.fuel_density.to_numpy(), terr.fuel_moisture.to_numpy(), terr.elevation.to_numpy()]
    return np.column_stack(cols)

def _forest(X, y):
    return RandomForestClassifier(120, min_samples_leaf=8, max_features="sqrt", n_jobs=-1, random_state=7).fit(X, y)

class Forecaster:
    def __init__(self, spread, th, terr, wx):
        self.s, self.th, self.terr, self.wx = spread, th, terr, wx

    def features(self, scenario, k):
        """Sensor features plus a simulator prior run from the known ignition with weather known at k."""
        wind = wind_series(self.wx, scenario, cutoff=k); rng = np.random.default_rng(1000 + k)
        a = ignite(IGNITION, 60)
        for t in range(k):
            a = self.s.step(a, wind[t], rng)
        return np.column_stack([obs_features(self.th, self.terr, scenario, k), (a > 0).mean(0), (a != 0).mean(0)])

    def physics(self, X, state_models, scenario, k, runs=60):
        """Monte Carlo from the estimated current state, using only weather known at k."""
        p_burn, p_aff = (m.predict_proba(X)[:, 1] for m in state_models)
        rng = np.random.default_rng(k)
        u = rng.random((runs, CELLS))
        affected = u < p_aff
        age = np.where(affected, -1, 0).astype(np.int16)
        age[affected & (rng.random((runs, CELLS)) < np.clip(p_burn / np.maximum(p_aff, 1e-6), 0, 1))] = 1
        start = age != 0
        wind = wind_series(self.wx, scenario, cutoff=k)
        out = []
        for h in range(1, 7):
            age = self.s.step(age, wind[min(k + h - 1, len(wind) - 1)], rng)
            if h in (3, 6):
                out.append(((age != 0) & ~start).mean(0))
        front = distance_transform_edt((p_burn < 0.3).reshape(N, N)).ravel()
        return np.column_stack([p_burn, p_aff, front, *out])

    def fit(self, truth, cuts):
        T = {k: truth[truth.cutoff_step == k].sort_values("cell_id") for k in cuts}
        X = {k: self.features("CAL01", k) for k in cuts}
        Xall = np.vstack([X[k] for k in cuts])
        self.state = [_forest(Xall, np.concatenate([T[k][t] for k in cuts])) for t in TARGETS[:2]]
        return self

    def predict(self, scenario, k):
        """State from the forests; new spread from the physics Monte Carlo (it beat a forest on holdout)."""
        phys = self.physics(self.features(scenario, k), self.state, scenario, k, runs=120)
        P = phys[:, [0, 1, 3, 4]].copy()
        P[~self.s.burnable] = 0
        return P, phys

def evaluate(fc, truth):
    """Expanding-window temporal holdout: train on earlier CAL01 cutoffs, test on a later one."""
    rows = []
    for k in (42, 54, 66):
        fc.fit(truth, [c for c in (18, 30, 42, 54) if c < k])
        P, phys = fc.predict("CAL01", k)
        t = truth[truth.cutoff_step == k].sort_values("cell_id")
        near = np.exp(-phys[:, 2] / 3) * (1 - phys[:, 1])   # naive baseline: proximity to front
        for j, name in enumerate(TARGETS):
            y = t[name].to_numpy()
            r = {"cutoff": k, "target": name, "prevalence": float(y.mean()),
                 "pr_auc": float(average_precision_score(y, P[:, j])),
                 "brier": float(brier_score_loss(y, P[:, j])),
                 "f1_at_0.3": float(f1_score(y, P[:, j] > 0.3)),
                 "precision_at_0.3": float(precision_score(y, P[:, j] > 0.3, zero_division=0)),
                 "recall_at_0.3": float(recall_score(y, P[:, j] > 0.3)), "roc_auc": float(roc_auc_score(y, P[:, j])),
                 "confusion_tn_fp_fn_tp": confusion_matrix(y, P[:, j] > 0.3).ravel().tolist()}
            if j > 1:
                r["pr_auc_proximity_baseline"] = float(average_precision_score(y, near))
            rows.append(r)
    return rows
