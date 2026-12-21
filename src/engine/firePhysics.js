/**
 * [MEMBER 1] Slope + Wind Fire Spread & Canyon Trap Detector
 *
 * Pure, deterministic wildfire spread model for a 40x40 Nilgiri grid (100m/cell).
 * - Rothermel-inspired slope factor (upslope acceleration / downhill damping)
 * - Wind vector alignment (downwind boost, upwind reduction)
 * - Nilgiri fuel weights (eucalyptus / grassland / shola / water / safe_exit)
 * - AI downwind ember-spotting cone (emberRisk 0..1)
 * - Canyon "chimney" trap detector (isTrap boolean)
 */

const CELL_M = 100;

const FUEL_WEIGHTS = {
  eucalyptus: 1.7,
  grassland: 1.25,
  shola: 0.4,
  safe_exit: 0.1,
  water: 0.0,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Wind direction vector (direction wind blows TO).
 * windDeg: 0° = North/upward (toward decreasing y), 90° = East, 180° = South.
 */
function windVector(windDeg) {
  const rad = degToRad(windDeg);
  return { x: Math.sin(rad), y: -Math.cos(rad) };
}

function normalize(dx, dy) {
  const mag = Math.hypot(dx, dy);
  if (mag === 0) return { x: 0, y: 0, mag: 0 };
  return { x: dx / mag, y: dy / mag, mag };
}

function getFuelWeight(fuel) {
  return FUEL_WEIGHTS[fuel] ?? 0.5;
}

/**
 * Rothermel-inspired slope factor between origin and target.
 * Uphill (target higher than origin): 1 + 5.275 * tan(theta)^2 (capped).
 * Downhill: 0.7x.
 * Flat: 1.0.
 */
function slopeFactor(originElev, targetElev, horizontalDistanceM) {
  const elevDiff = targetElev - originElev;
  if (horizontalDistanceM <= 0) return 1;

  if (elevDiff > 0) {
    const tanTheta = elevDiff / horizontalDistanceM;
    // Cap tan(theta) to avoid extreme/NaN blow-ups on cliffs (caps at ~63deg).
    const cappedTan = Math.min(tanTheta, 2.0);
    const boost = 1 + 5.275 * cappedTan * cappedTan;
    return Math.min(boost, 12); // reasonable cap for stability
  }

  if (elevDiff < 0) {
    return 0.7;
  }

  return 1.0;
}

/**
 * Wind alignment factor based on dot product between spread direction and wind direction.
 * Returns a multiplier > 1 downwind, < 1 upwind.
 */
function windFactor(dx, dy, windDeg, windSpeed) {
  const dir = normalize(dx, dy);
  if (dir.mag === 0) return 1;

  const w = windVector(windDeg);
  const dot = dir.x * w.x + dir.y * w.y; // -1..1

  // Scale wind influence by speed. 15 km/h ~ neutral reference.
  const speedScale = clamp(windSpeed / 25, 0, 2);
  // Downwind boost up to ~2.0 at strong tailwind, upwind reduction down to ~0.35.
  const factor = 1 + 0.9 * speedScale * dot;
  return clamp(factor, 0.25, 2.4);
}

/**
 * Compute fire risk for a single cell based on origin, terrain, wind, fuel, and time.
 * Returns a value in [0, 1].
 */
function computeFireRisk(origin, cell, windDeg, windSpeed, minutes) {
  if (cell.x === origin.x && cell.y === origin.y) return 1;

  const fuelWeight = getFuelWeight(cell.fuel);
  if (fuelWeight <= 0) return 0; // water / non-burnable

  const dx = cell.x - origin.x;
  const dy = cell.y - origin.y;
  const distCells = Math.hypot(dx, dy);
  const distM = distCells * CELL_M;

  // Base spread rate (m/min) for neutral grassland at flat, no-wind.
  // ~10 m/min => 600 m/hr, reasonable for surface fire; modulated by factors.
  const baseMPerMin = 10;

  const sFactor = slopeFactor(origin.elevation, cell.elevation, distM);
  const wFactor = windFactor(dx, dy, windDeg, windSpeed);

  // Slight local-slope influence: very steep target cells are a bit harder to ignite
  // laterally but upslope runs are already captured by sFactor; apply a mild penalty.
  const localSlopePenalty = 1 - clamp((cell.slopeDeg - 30) / 60, 0, 0.25);

  const effectiveRate = baseMPerMin * fuelWeight * sFactor * wFactor * localSlopePenalty;
  if (effectiveRate <= 0) return 0;

  const reachM = effectiveRate * minutes;
  if (reachM <= 0) return 0;

  // Smooth logistic falloff around the reach distance for a realistic front.
  // Gives ~0.5 near the front, ~1 near origin, tapering to 0 ahead.
  const softness = Math.max(25, reachM * 0.22);
  const risk = 1 / (1 + Math.exp((distM - reachM) / softness));

  // Normalize so very close cells are fully involved.
  const normalized = risk;

  // Small floor cutoff to avoid tiny noise across the whole map.
  if (normalized < 0.02) return 0;
  return clamp(normalized, 0, 1);
}

/**
 * Determine if a cell is on the active flame front / actively burning.
 * Active fire touches eucalyptus/grassland when risk is high enough.
 */
function isActiveFire(cell) {
  return cell.fireRisk >= 0.55;
}

function isSpottingFuel(fuel) {
  return fuel === 'eucalyptus' || fuel === 'grassland';
}

/**
 * Check whether a target lies inside a downwind spotting cone from a source.
 * Cone: within +/- 28 degrees of wind direction, distance 3..8 cells.
 * Returns the max ember probability contribution (0..1) or 0.
 */
function spottingContribution(source, target, windDeg, windSpeed) {
  if (!isActiveFire(source)) return 0;
  if (!isSpottingFuel(source.fuel)) return 0;
  if (windSpeed <= 18) return 0;

  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 3 || dist > 8) return 0;

  const dir = normalize(dx, dy);
  const w = windVector(windDeg);
  const dot = clamp(dir.x * w.x + dir.y * w.y, -1, 1);
  const angleDeg = (Math.acos(dot) * 180) / Math.PI;

  // Cone half-angle: widens slightly with wind speed (realistic spotting spread).
  const coneHalfAngle = 22 + clamp((windSpeed - 18) * 0.6, 0, 12); // 22..34 deg
  if (angleDeg > coneHalfAngle) return 0;

  // Probability falls off with distance and off-axis angle.
  const distT = (dist - 3) / 5; // 0 at 3 cells, 1 at 8 cells
  const angleT = angleDeg / coneHalfAngle; // 0 on axis, 1 at edge

  // Stronger spotting from eucalyptus (oily bark/embers).
  const fuelBoost = source.fuel === 'eucalyptus' ? 1.0 : 0.75;
  // Stronger with higher wind.
  const windBoost = clamp((windSpeed - 18) / 20, 0.15, 1.0);

  const prob = fuelBoost * windBoost * (1 - distT * 0.6) * (1 - angleT * 0.55);
  return clamp(prob, 0, 1);
}

/**
 * A cell is "inside the steep V-shaped ravine / chimney" if it has steep local slope
 * OR is flanked by steep walls on its east/west sides (canyon floor between walls).
 */
function isInSteepRavine(grid, x, y) {
  const cell = grid[y][x];
  if (cell.slopeDeg > 18) return true;

  // Flanked by steep walls: check immediate east/west neighbors for steep slopes
  // and a lower local elevation (canyon floor / gully).
  const left = x > 0 ? grid[y][x - 1] : null;
  const right = x < grid[0].length - 1 ? grid[y][x + 1] : null;
  const leftSteep = left && left.slopeDeg > 18;
  const rightSteep = right && right.slopeDeg > 18;

  if (leftSteep && rightSteep) return true;

  // Also consider a steep wall on one side with higher ground on the other
  // (edge of chimney) while sitting lower than the wall.
  if (leftSteep && left.elevation - cell.elevation > 10) return true;
  if (rightSteep && right.elevation - cell.elevation > 10) return true;

  return false;
}

/**
 * Simulate fire spread over a Nilgiri terrain grid.
 *
 * @param {Array<Array<object>>} baseGrid - 40x40 grid from createNilgiriGrid()
 * @param {{x:number,y:number}} fireOrigin - ignition cell coordinates
 * @param {number} windDeg - wind direction in degrees (0 = North/upward)
 * @param {number} windSpeed - wind speed in km/h
 * @param {number} minutes - simulation time horizon
 * @returns {Array<Array<object>>} new grid with updated fireRisk, emberRisk, isTrap
 */
export function simulateFire(baseGrid, fireOrigin, windDeg = 0, windSpeed = 15, minutes = 30) {
  const size = baseGrid.length;
  if (!size || !baseGrid[0] || baseGrid[0].length !== size) {
    throw new Error('simulateFire expects a square 2D grid');
  }

  const ox = clamp(Math.round(fireOrigin?.x ?? 0), 0, size - 1);
  const oy = clamp(Math.round(fireOrigin?.y ?? 0), 0, size - 1);
  const originCell = baseGrid[oy][ox];

  // Clone grid (no mutation of baseGrid).
  const next = baseGrid.map((row) =>
    row.map((cell) => ({
      ...cell,
      fireRisk: 0,
      emberRisk: 0,
      isTrap: false,
    }))
  );

  // Pass 1: compute fireRisk for every cell.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      next[y][x].fireRisk = computeFireRisk(originCell, baseGrid[y][x], windDeg, windSpeed, minutes);
      // Origin is always burning unless it's water (shouldn't happen, but be safe).
      if (x === ox && y === oy) {
        next[y][x].fireRisk = baseGrid[y][x].fuel === 'water' ? 0 : 1;
      }
      // Water never carries fire risk.
      if (baseGrid[y][x].fuel === 'water') {
        next[y][x].fireRisk = 0;
      }
    }
  }

  // Pass 2: downwind ember spotting from active fire on eucalyptus/grassland.
  if (windSpeed > 18) {
    const sources = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const cell = next[y][x];
        if (isActiveFire(cell) && isSpottingFuel(cell.fuel)) {
          sources.push(cell);
        }
      }
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const targetBase = baseGrid[y][x];
        const target = next[y][x];

        // Exclude water and damp shola from ember risk.
        if (targetBase.fuel === 'water' || targetBase.fuel === 'shola') {
          target.emberRisk = 0;
          continue;
        }

        let maxProb = 0;
        for (let i = 0; i < sources.length; i++) {
          const prob = spottingContribution(sources[i], target, windDeg, windSpeed);
          if (prob > maxProb) maxProb = prob;
          // Early exit not necessary at this grid size; keep deterministic.
        }

        // Embers only matter ahead of / outside the already-burning core.
        // Keep a small residual if already burning, but cap below fireRisk.
        if (maxProb > 0) {
          target.emberRisk = clamp(maxProb, 0, 1);
        }
      }
    }
  }

  // Pass 3: canyon "chimney" trap detector.
  // Flag unburned cells (fireRisk < 0.6) inside steep V-shaped ravine,
  // upslope of active fire (cell.y < fireOrigin.y), and with fireRisk > 0.12 or emberRisk > 0.35.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = next[y][x];
      const base = baseGrid[y][x];

      if (cell.fireRisk >= 0.6) {
        cell.isTrap = false;
        continue;
      }
      if (base.fuel === 'water' || base.fuel === 'safe_exit') {
        cell.isTrap = false;
        continue;
      }

      const upslopeOfFire = cell.y < oy;
      const inRavine = isInSteepRavine(baseGrid, x, y);
      const threatened = cell.fireRisk > 0.12 || cell.emberRisk > 0.35;

      cell.isTrap = Boolean(upslopeOfFire && inRavine && threatened);
    }
  }

  return next;
}
