"""Deterministic risk -> resource -> action workflow at a checkpoint, with human approval.
No LLM. Each agent returns evidence that is stored with the decision."""
import json, time
import numpy as np
from . import data, ops, engine, spread

PLANS = engine.OUT / "plans"

def risk_agent(sim, age, wind):
    a = np.repeat(age[None], 40, 0); rng = np.random.default_rng(11)
    for _ in range(6):
        a = sim.step(a, wind, rng)
    p = ((a != 0) & (age == 0)).mean(0)
    burning = age > 0
    sectors = {}
    if burning.any():
        dy, dx = data.ROW - data.ROW[burning].mean(), data.COL - data.COL[burning].mean()
        for name, m in (("north", dy > np.abs(dx)), ("south", -dy > np.abs(dx)), ("east", dx >= np.abs(dy)), ("west", -dx >= np.abs(dy))):
            sectors[name] = float(p[m].sum().round(1))
    expected = float(p.sum())
    return {"burning_cells": int(burning.sum()), "expected_new_ha_60min": round(expected, 1),
            "expected_new_ha_by_sector": sectors, "priority_sector": max(sectors, key=sectors.get) if sectors else None,
            "urgency": "HIGH" if expected > 100 else "MEDIUM" if expected > 25 else "LOW",
            "wind_toward_deg": float(np.degrees(np.arctan2(wind[0], wind[1])) % 360),
            "uncertainty": "State comes from a simulation, not a live observation."}

def resource_agent(res, age, wind, reserve):
    open_ = age == 0
    cand, down = ops.risk_agent(age > 0, open_, wind)
    units = []
    for n, r in enumerate(res.itertuples()):
        mins = float(ops.dist_m(int(r.i), cand).min() / r.speed_m_per_min) if len(cand) else None
        units.append({"unit": r.unit_id, "pos": int(r.i), "speed": float(r.speed_m_per_min),
                      "capacity_cells": int(r.capacity_cells), "cooldown_min": int(r.cooldown_min),
                      "reserved": n >= len(res) - reserve, "travel_min": None if mins is None else round(mins, 1)})
    return cand, down, units

def action_agent(cand, down, units):
    free = [u for u in units if not u["reserved"]]
    if not len(cand) or not free:
        return [], [u["unit"] for u in free]
    pairs = ops.action_agent(free, cand, down)
    plan = [{"unit": u["unit"], "cell": f"C{int(c):04d}",
             "eta_min": round(float(ops.dist_m(u["pos"], c)) / u["speed"], 1),
             "travel_km": round(float(ops.dist_m(u["pos"], c)) / 1000, 2),
             "why": "downwind side of the fire" if down[list(cand).index(c)] > 0.3 else "closes the line on a flank"}
            for u, c in pairs]
    return plan, [u["unit"] for u in free if u["unit"] not in {p["unit"] for p in plan}]

def plan(scenario="CAL01", step=18, reserve=0):
    terr, wx, res, _, _ = engine.base()
    sim = engine.make("data_driven", scenario)
    wind = data.wind_series(wx, scenario, cutoff=step)
    age = spread.ignite(data.IGNITION, 1); rng = np.random.default_rng(500)
    for t in range(step):
        age = sim.step(age, wind[t], rng)
    age = age[0]
    risk = risk_agent(sim, age, wind[step])
    cand, down, units = resource_agent(res, age, wind[step], reserve)
    assignments, unassigned = action_agent(cand, down, units)
    out = {"id": f"{scenario}-{step}-r{reserve}", "scenario": scenario, "step": step, "risk": risk,
           "resources": units, "assignments": assignments, "unassigned_units": unassigned,
           "alternative": "Send every unit to the nearest line cell (baseline).",
           "status": "PENDING_HUMAN_APPROVAL", "history": []}
    PLANS.mkdir(parents=True, exist_ok=True)
    f = PLANS / f"{out['id']}.json"
    if f.exists():
        old = json.loads(f.read_text()); out["status"], out["history"] = old["status"], old["history"]
    f.write_text(json.dumps(out))
    return out

def decide(plan_id, decision, officer):
    f = PLANS / f"{plan_id}.json"
    if "/" in plan_id or "\\" in plan_id or not f.exists():
        raise KeyError(plan_id)
    if decision not in ("APPROVED", "REJECTED"):
        raise ValueError("decision must be APPROVED or REJECTED")
    p = json.loads(f.read_text())
    if p["status"] != "PENDING_HUMAN_APPROVAL":
        raise ValueError("plan already decided")
    p["status"] = decision; p["history"].append({"decision": decision, "officer": officer, "at": time.time()})
    f.write_text(json.dumps(p))
    return p
