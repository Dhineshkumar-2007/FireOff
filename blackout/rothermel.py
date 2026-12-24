"""Rothermel (1972) surface fire spread with Albini weighting, Anderson (1982) fuel models and an
elliptical directional shape. Land-cover -> fuel-model mapping, wind adjustment factors and moisture
blend are PROVISIONAL assumptions, not Nilgiris field data."""
import numpy as np
from .data import N, CELLS, ROW, COL

# (load lb/ft2, surface-area/volume 1/ft, live?) ; depth ft ; dead moisture of extinction ; wind factor
FUELS = {
    "grass":  dict(cls=[(0.034, 3500, 0)], depth=1.0, mx=0.12, waf=0.36),                      # FM1
    "shrub":  dict(cls=[(0.046, 2000, 0), (0.023, 109, 0), (0.092, 1500, 1)], depth=2.0, mx=0.20, waf=0.36),  # FM5
    "forest": dict(cls=[(0.138, 2000, 0), (0.092, 109, 0), (0.230, 30, 0), (0.092, 1500, 1)], depth=1.0, mx=0.25, waf=0.20),  # FM10
}
LIVE_MOISTURE, FT = 0.9, 0.3048

def fuel_behaviour(name, dead_m, load_scale=1.0):
    """Returns no-wind/no-slope rate (ft/min) and the constants needed for wind, slope and intensity."""
    f = FUELS[name]
    w = np.array([c[0] for c in f["cls"]]) * load_scale; s = np.array([c[1] for c in f["cls"]], float)
    live = np.array([c[2] for c in f["cls"]], bool)
    area = s * w / 32.0; total = area.sum()
    m = np.where(live, LIVE_MOISTURE, dead_m)
    wd = (w * np.exp(-138 / s))[~live].sum(); wl = (w * np.exp(-500 / s))[live].sum()
    mx_live = max(2.9 * wd / wl * (1 - dead_m / f["mx"]) - 0.226, f["mx"]) if wl else f["mx"]
    sigma, react, sink = 0.0, 0.0, 0.0
    for is_live, mx in ((False, f["mx"]), (True, mx_live)):
        sel = live == is_live
        if not sel.any():
            continue
        fij = area[sel] / area[sel].sum(); fi = area[sel].sum() / total
        sigma += fi * (fij * s[sel]).sum()
        r = min((fij * m[sel]).sum() / mx, 1.0)
        react += (fij * w[sel]).sum() * (1 - 0.0555) * max(1 - 2.59 * r + 5.11 * r**2 - 3.52 * r**3, 0)
        sink += fi * (fij * np.exp(-138 / s[sel]) * (250 + 1116 * m[sel])).sum()
    rho_b = w.sum() / f["depth"]; beta = rho_b / 32.0; ratio = beta / (3.348 * sigma**-0.8189)
    a = 133 * sigma**-0.7913; gmax = sigma**1.5 / (495 + 0.0594 * sigma**1.5)
    ir = gmax * ratio**a * np.exp(a * (1 - ratio)) * 8000 * react * 0.174 * 0.01**-0.19
    xi = np.exp((0.792 + 0.681 * sigma**0.5) * (beta + 0.1)) / (192 + 0.2595 * sigma)
    return dict(r0=ir * xi / (rho_b * sink), ir=ir, sigma=sigma, beta=beta,
                C=7.47 * np.exp(-0.133 * sigma**0.55), B=0.02526 * sigma**0.54,
                E=ratio ** -(0.715 * np.exp(-3.59e-4 * sigma)), waf=f["waf"])

def dead_moisture(temp_c, rh, cell_moisture):
    """Simard equilibrium moisture from weather, scaled by how wet the cell is relative to the grid
    median (0.242). The dataset value is used as a relative index, not as dead fuel moisture."""
    t = temp_c * 9 / 5 + 32
    if rh < 10:   emc = 0.03229 + 0.281073 * rh - 0.000578 * rh * t
    elif rh < 50: emc = 2.22749 + 0.160107 * rh - 0.01478 * t
    else:         emc = 21.0606 + 0.005565 * rh**2 - 0.00035 * rh * t - 0.483199 * rh
    return float(np.clip(emc / 100 * cell_moisture / 0.242, 0.02, 0.4))

class Rothermel:
    """Deterministic arrival-progress propagation; same step() interface as the data-driven model."""
    def __init__(self, terr, air=(25.0, 45.0), rate=1.0, duration=6):
        self.t, self.air, self.rate, self.duration = terr, air, rate, duration
        self.burnable = terr.burnable.to_numpy()
        el = terr.elevation.to_numpy().reshape(N, N)
        gy, gx = np.gradient(el, 100.0)
        self.grad = np.stack([gx.ravel(), gy.ravel()], 1)
        self.slope_deg = np.degrees(np.arctan(np.hypot(gx, gy))).ravel()
        self.aspect_deg = (np.degrees(np.arctan2(-gx, -gy)) % 360).ravel()
        self.reset(); self._cache = {}

    def reset(self):
        self.progress = None; self.steps = 0

    def fields(self, wind):
        """Per-cell head-fire rate (m/min), head direction, eccentricity, intensity kW/m, flame m."""
        key = tuple(np.round(wind * 2).astype(int))
        if key in self._cache:
            return self._cache[key]
        w = np.array(key) / 2.0
        head, ecc = np.zeros(CELLS), np.zeros(CELLS); vec = np.zeros((CELLS, 2))
        inten, flame = np.zeros(CELLS), np.zeros(CELLS)
        mo = self.t.fuel_moisture.to_numpy().round(2); fd = self.t.fuel_density.to_numpy().round(1)
        lc = self.t.land_cover.to_numpy(); memo = {}
        for i in np.where(self.burnable)[0]:
            k = (lc[i], mo[i], fd[i])
            if k not in memo:
                memo[k] = fuel_behaviour(lc[i], dead_moisture(*self.air, mo[i]), 0.5 + fd[i])
            b = memo[k]
            u = np.linalg.norm(w) * b["waf"] * 196.85                   # midflame ft/min
            phi_w = b["C"] * u ** b["B"] * b["E"]
            g = self.grad[i]; tan = np.linalg.norm(g)
            phi_s = 5.275 * b["beta"] ** -0.3 * tan**2
            v = phi_w * w / (np.linalg.norm(w) + 1e-9) + phi_s * g / (tan + 1e-9)
            phi = np.linalg.norm(v)
            r = b["r0"] * (1 + phi)                                      # ft/min
            head[i] = r * FT; vec[i] = v / (phi + 1e-9)
            mph = (phi / (b["C"] * b["E"])) ** (1 / b["B"]) / 88 if phi > 0 else 0.0   # effective wind
            mph = min(mph, 20)
            lb = 0.936 * np.exp(0.2566 * mph) + 0.461 * np.exp(-0.1548 * mph) - 0.397
            ecc[i] = np.sqrt(max(lb * lb - 1, 0)) / lb
            btu = b["ir"] * (384 / b["sigma"]) * r / 60                  # BTU/ft/s
            inten[i] = btu * 3.4613; flame[i] = 0.45 * btu**0.46 * FT
        self._cache[key] = (head, vec, ecc, inten, flame)
        return self._cache[key]

    def step(self, age, wind, rng=None, blocked=None):
        head, vec, ecc, _, _ = self.fields(wind)
        if self.progress is None:
            self.progress = np.zeros(age.shape)
        out = age.copy()
        for _ in range(10):                                              # 1-minute substeps
            inc = np.zeros(age.shape)
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    if not (dr or dc):
                        continue
                    r, c = ROW + dr, COL + dc
                    src = np.where((r >= 0) & (r < N) & (c >= 0) & (c < N))[0]; tgt = src + dr * N + dc
                    d = np.hypot(dr, dc)
                    cos = vec[src] @ (np.array([dc, dr]) / d)
                    speed = head[src] * (1 - ecc[src]) / (1 - ecc[src] * cos) * self.rate
                    inc[:, tgt] = np.maximum(inc[:, tgt], (out[:, src] > 0) * speed / (100 * d))
            self.progress += inc * self.burnable
            new = (out == 0) & (self.progress >= 1)
            if blocked is not None:
                new &= ~blocked
            out[new] = 1
        burning = age > 0
        out[burning] += 1
        out[out > self.duration] = -1
        return out
