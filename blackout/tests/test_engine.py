import numpy as np, pytest
from blackout import data, ops, engine, spread, agents, scenario
from blackout.rothermel import fuel_behaviour

def test_rothermel_moisture_slows_fire_and_extinguishes():
    assert fuel_behaviour("grass", 0.05)["r0"] > fuel_behaviour("grass", 0.09)["r0"] > 0
    assert fuel_behaviour("grass", 0.20)["r0"] < 1e-9

def test_rothermel_wind_direction_and_rock():
    sim = engine.make("rothermel", rate=2.0); a = spread.ignite(data.IGNITION, 1)
    for _ in range(30):
        a = sim.step(a, np.array([6.0, 0.0]))
    hit = np.where(a[0] != 0)[0]
    assert data.COL[hit].mean() > data.COL[data.IGNITION] and not (a[0][~sim.burnable] != 0).any()

def test_units_never_overlap_and_reserve_is_held():
    _, wx, res, _, _ = engine.base(); log = []
    ops.run(engine.make(), res, data.wind_series(wx, "CAL01"), "optimized", 1, reserve=2, log=log)
    assert log and {j["unit"] for j in log} <= set(res.unit_id[:-2])
    for u, cap, cool in zip(res.unit_id, res.capacity_cells, res.cooldown_min):
        jobs = [j for j in log if j["unit"] == u]
        for a, b in zip(jobs, jobs[1:]):
            assert b["assigned_min"] + 10 >= a["done_min"]
        for n in range(cap, len(jobs), cap):                    # rest after each full load
            assert jobs[n]["assigned_min"] + 10 >= jobs[n - 1]["done_min"] + cool

def test_plan_needs_one_human_decision():
    p = agents.plan("CAL01", 18, reserve=1)
    assert len({a["unit"] for a in p["assignments"]}) == len(p["assignments"]) <= 5
    (agents.PLANS / f"{p['id']}.json").unlink(); p = agents.plan("CAL01", 18, reserve=1)
    assert p["status"] == "PENDING_HUMAN_APPROVAL"
    assert agents.decide(p["id"], "APPROVED", "test")["status"] == "APPROVED"
    with pytest.raises(ValueError):
        agents.decide(p["id"], "REJECTED", "test")
    (agents.PLANS / f"{p['id']}.json").unlink()

def test_scenario_is_reproducible_and_validated():
    a, b = scenario.run(hours=3), scenario.run(hours=3)
    assert a["frames"] == b["frames"] and len(a["frames"]["optimized"]) == 18
    with pytest.raises(ValueError):
        scenario.run(ignition=9999)

def test_api_scenario_and_plan():
    from fastapi.testclient import TestClient
    from backend.app.main import app
    c = TestClient(app)
    assert c.post("/api/v1/mission01/scenario", json={"ignition": 9999}).status_code == 422
    r = c.post("/api/v1/mission01/scenario", json={"engine": "rothermel"})
    assert r.status_code == 200 and len(r.json()["frames"]["optimized"]) == 72
    p = c.post("/api/v1/mission01/plan", json={}).json()
    assert p["assignments"]
    assert c.post("/api/v1/mission01/plan/nope/decision", json={"decision": "APPROVED", "officer": "x"}).status_code == 404
