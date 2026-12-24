import numpy as np
from blackout import data, spread, ops

def setup_module():
    global terr, sim, res
    terr, res = data.terrain(), data.resources()
    model, _ = spread.train(data.transitions())
    sim = spread.Spread(model, terr, 0.85, 6)

WIND = np.tile([-4.0, 0.0], (90, 1))

def test_grid_and_cleaning():
    assert len(terr) == 4096 and terr.elevation.between(0, 4000).all() and terr.fuel_density.between(0, 1).all()
    w = data.weather_packets()
    assert w.wind_speed.dropna().between(0, 40).all() and w.wind_from_deg.dropna().between(0, 360).all()
    assert data.thermal().value.between(0, 1).all()

def test_rock_never_burns_and_no_reignition():
    rng = np.random.default_rng(0); a = spread.ignite(data.IGNITION, 4); gone = np.zeros(a.shape, bool)
    for _ in range(30):
        a = sim.step(a, WIND[0], rng)
        assert not (a[:, ~sim.burnable] != 0).any() and not (a[gone] != -1).any()
        gone |= a == -1

def test_wind_pushes_fire():
    rng = np.random.default_rng(0); a = spread.ignite(data.IGNITION, 40)
    for _ in range(10):
        a = sim.step(a, np.array([-8.0, 0.0]), rng)
    assert data.COL[np.where(a != 0)[1]].mean() < data.COL[data.IGNITION]

def test_dispatch_reproducible_and_helps():
    x = ops.run(sim, res, WIND, "optimized", 3)
    assert x == ops.run(sim, res, WIND, "optimized", 3)
    assert x["burned_ha"] <= ops.run(sim, res, WIND, "optimized", 3, start=10**6)["burned_ha"]
