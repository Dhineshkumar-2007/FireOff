"""Stochastic spread model: per-neighbour ignition probability learned from historical
transitions on physical drivers, then calibrated (rate, burn duration) on CAL01 only."""
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import GroupShuffleSplit
from sklearn.metrics import average_precision_score, roc_auc_score, brier_score_loss
from .data import N, CELLS, ROW, COL

FEATS = ["fuel_density", "moisture", "slope_deg", "wind_toward_target_ms", "distance_m"]
DIRS = [(dr, dc) for dr in (-1, 0, 1) for dc in (-1, 0, 1) if dr or dc]

def train(tr):
    X, y = tr[FEATS].to_numpy(), tr.ignited_next_step.to_numpy()
    a, b = next(GroupShuffleSplit(1, test_size=0.25, random_state=7).split(X, y, tr.scenario_id))
    models = {"logistic": LogisticRegression(max_iter=2000),
              "gradient_boosting": HistGradientBoostingClassifier(max_depth=3, learning_rate=0.05, max_iter=200, random_state=7)}
    metrics = {"split": "held-out historical scenarios", "test_rows": len(b), "positive_rate": float(y[b].mean()),
               "constant_baseline_brier": float(brier_score_loss(y[b], np.full(len(b), y[a].mean())))}
    for name, m in models.items():
        p = m.fit(X[a], y[a]).predict_proba(X[b])[:, 1]
        metrics[name] = {"pr_auc": float(average_precision_score(y[b], p)), "roc_auc": float(roc_auc_score(y[b], p)),
                         "brier": float(brier_score_loss(y[b], p))}
    best = min(models, key=lambda n: metrics[n]["brier"])
    metrics["selected"] = best
    return models[best], metrics

class Spread:
    def __init__(self, model, terr, rate=1.0, duration=6):
        self.model, self.t, self.rate, self.duration = model, terr, rate, duration
        self.burnable = terr.burnable.to_numpy()
        self.links = []
        for dr, dc in DIRS:                       # (dr, dc) = offset from source to target
            r, c = ROW + dr, COL + dc
            ok = (r >= 0) & (r < N) & (c >= 0) & (c < N)
            tgt = np.where(ok)[0] + dr * N + dc
            self.links.append((np.where(ok)[0], tgt, 100.0 * np.hypot(dr, dc), np.array([dc, dr]) / np.hypot(dr, dc)))
        self._cache = {}

    def probs(self, wind):
        key = tuple(np.round(wind * 2).astype(int))
        if key not in self._cache:
            w = np.array(key) / 2.0
            el, fd, mo = (self.t[c].to_numpy() for c in ("elevation", "fuel_density", "fuel_moisture"))
            out = []
            for src, tgt, dist, unit in self.links:
                X = np.column_stack([fd[tgt], mo[tgt], np.degrees(np.arctan((el[tgt] - el[src]) / dist)),
                                     np.full(len(tgt), np.clip(w @ unit, -12, 12)), np.full(len(tgt), dist)])
                p = self.model.predict_proba(X)[:, 1]
                out.append(np.clip(p * self.rate, 0, 0.95) * self.burnable[tgt])
            self._cache[key] = out
        return self._cache[key]

    def step(self, age, wind, rng, blocked=None):
        """age (runs, cells): 0 unburned, k>0 burning for k steps, -1 burned out."""
        burning = age > 0
        keep = np.ones(age.shape)
        for (src, tgt, _, _), p in zip(self.links, self.probs(wind)):
            keep[:, tgt] *= 1 - p * burning[:, src]
        new = (age == 0) & (rng.random(age.shape) > keep)
        if blocked is not None:
            new &= ~blocked
        out = age.copy()
        out[burning] += 1
        out[out > self.duration] = -1
        out[new] = 1
        return out

def ignite(cell, runs):
    a = np.zeros((runs, CELLS), dtype=np.int16); a[:, cell] = 1
    return a

def calibrate(model, terr, wind, truth, ignition):
    target = truth.groupby("cutoff_step")[["affected_now", "burning_now"]].sum()
    best = None
    for rate in (0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 1.0, 1.2, 1.5):
        for dur in (3, 4, 6, 8, 12):
            s = Spread(model, terr, rate, dur); rng = np.random.default_rng(1)
            a = ignite(ignition, 12); err = 0.0
            for t in range(1, 67):
                a = s.step(a, wind[t - 1], rng)
                if t in target.index:
                    err += abs((a != 0).sum(1).mean() - target.affected_now[t]) / target.affected_now[t]
                    err += abs((a > 0).sum(1).mean() - target.burning_now[t]) / target.burning_now[t]
            if best is None or err < best[0]:
                best = (err, rate, dur, s)
    return best[3], {"rate_multiplier": best[1], "burn_duration_steps": best[2],
                     "mean_relative_error": best[0] / (2 * len(target))}
