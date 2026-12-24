"""Containment: 6 units build firebreak cells. Both strategies share fire seeds and rules.
Agents: risk (ranks cells), resource (free units/travel, in run), action (assignment)."""
import numpy as np
from scipy.optimize import linear_sum_assignment
from .data import N, CELLS, ROW, COL, IGNITION, STEPS, STEP_MIN
from .spread import ignite

WORK_MIN = 5.0      # ASSUMPTION: minutes to treat one 100 m cell

def dist_m(a, b):
    return 100.0 * np.hypot(ROW[a] - ROW[b], COL[a] - COL[b])

def neighbours(mask):
    m = mask.reshape(N, N); p = np.pad(m, 1)
    out = np.zeros_like(m)
    for dr in (0, 1, 2):
        for dc in (0, 1, 2):
            out |= p[dr:dr + N, dc:dc + N]
    return out.ravel()

def risk_agent(burning, open_, wind):
    """Candidate line = cells in the second ring ahead of the fire, scored by how far downwind they lie."""
    near = neighbours(burning)
    cand = np.where(neighbours(near) & ~near & open_)[0]
    if not len(cand):
        return cand, cand
    v = np.array([COL[cand] - COL[burning].mean(), ROW[cand] - ROW[burning].mean()])
    down = (wind @ v) / (np.linalg.norm(wind) * np.linalg.norm(v, axis=0) + 1e-9)
    return cand, down

def action_agent(free, cand, down, weight=10.0):
    """One-to-one assignment: minimise minutes to finish the cell, minus a downwind bonus."""
    cost = np.array([dist_m(u["pos"], cand) / u["speed"] + WORK_MIN - weight * down for u in free])
    return [(free[a], cand[b]) for a, b in zip(*linear_sum_assignment(cost))]

def run(spread, res, wind, strategy, seed, start=6, record=False, ignition=IGNITION, reserve=0, log=None):
    """reserve: number of units held back. log: optional list that receives every assignment."""
    getattr(spread, "reset", lambda: None)()
    res = res.iloc[:max(len(res) - reserve, 0)]
    rng = np.random.default_rng(seed)
    age = ignite(ignition, 1); blocked = np.zeros(CELLS, bool)
    units = [{"id": r.unit_id, "pos": int(r.i), "speed": r.speed_m_per_min, "cap": int(r.capacity_cells),
              "left": int(r.capacity_cells), "cool": r.cooldown_min, "free_at": 0.0, "job": None} for r in res.itertuples()]
    travel = 0.0; frames = []; contained = None; used = set(); busy = 0.0
    for t in range(STEPS):
        now = t * STEP_MIN
        for u in units:                       # arrivals: line counts only if the cell is still unburned
            if u["job"] is not None and u["free_at"] <= now + STEP_MIN:
                c = u["job"]; u["pos"] = c; u["job"] = None; u["left"] -= 1
                if age[0, c] == 0: blocked[c] = True
                if u["left"] == 0: u["free_at"] += u["cool"]; u["left"] = u["cap"]
        free = [u for u in units if u["job"] is None and u["free_at"] <= now + STEP_MIN]
        burning = age[0] > 0
        if t >= start and free and burning.any():
            open_ = (age[0] == 0) & ~blocked & spread.burnable
            for u in units:
                if u["job"] is not None: open_[u["job"]] = False
            if strategy == "baseline":        # nearest safe cell next to the fire perimeter ring
                ring = neighbours(neighbours(burning)) & ~neighbours(burning) & open_
                for u in free:
                    c = np.where(ring)[0]
                    if len(c):
                        best = c[np.argmin(dist_m(u["pos"], c))]; ring[best] = False
                        travel += _assign(u, best, now)
            else:
                cand, down = risk_agent(burning, open_, wind[t])
                if len(cand):
                    for u, c in action_agent(free, cand, down): travel += _assign(u, c, now)
        for u in units:
            if u["job"] is not None and u["id"] not in used | {None}: used.add(u["id"])
            if u["job"] is not None:
                busy += STEP_MIN
                if log is not None and u.get("logged") != (u["job"], u["free_at"]):
                    u["logged"] = (u["job"], u["free_at"])
                    log.append({"unit": u["id"], "cell": u["job"], "assigned_min": now, "done_min": u["free_at"]})
        age = spread.step(age, wind[t], rng, blocked[None])
        if contained is None and not (age > 0).any(): contained = (t + 1) * STEP_MIN
        if record:
            state = np.where(age[0] > 0, 1, np.where(age[0] < 0, 2, 0)); state[blocked] = 3
            frames.append({"s": "".join(map(str, state)), "u": [u["pos"] for u in units]})
    out = {"burned_ha": int((age[0] != 0).sum()), "travel_km": travel / 1000, "line_cells": int(blocked.sum()),
           "contained_min": contained,
           "units_used": len(used), "utilization_pct": 100 * busy / max(len(units) * (STEPS - start) * STEP_MIN, 1)}
    return (out, frames) if record else out

def _assign(u, cell, now):
    d = float(dist_m(u["pos"], cell))
    u["job"] = int(cell); u["free_at"] = max(u["free_at"], now) + d / u["speed"] + WORK_MIN
    return d
