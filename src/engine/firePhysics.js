/**
 * [LOCAL DIGITAL-TWIN FALLBACK] Simplified Heuristic Fire Spread
 *
 * PROVENANCE: SIMULATION only. The canonical fire-spread engine for decision
 * support is the backend (`backend/app/simulation/fire_simulator.py`). This
 * browser module is a local scenario fallback so the digital twin works
 * offline; it is NOT a validated physical fire model (e.g. it does not
 * implement Rothermel, FARSITE, or any empirically calibrated spread law).
 *
 * Local surrogate burn/ember scores come from the deterministic seed-weight
 * demo MLP (src/ai/fireSpreadModel.js), shaped by simplified terrain/wind
 * arrival heuristics:
 *
 *   demo seed-weight scores -> simplified terrain/wind envelope -> risk grid
 *
 * Canyon trap geometry and non-burnable barriers remain heuristic constraints.
 * All inference is local; no network or external API is used.
 */

import { predictFireGrid } from '../ai/fireSpreadModel.js';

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
 * Simplified heuristic slope factor (NOT the Rothermel slope model).
 */
function slopeFactor(originElev, targetElev, horizontalDistanceM) {
  const elevDiff = targetElev - originElev;
  if (horizontalDistanceM <= 0) return 1;

  if (elevDiff > 0) {
    const tanTheta = elevDiff / horizontalDistanceM;
    const cappedTan = Math.min(tanTheta, 2.0);
    const boost = 1 + 5.275 * cappedTan * cappedTan;
    return Math.min(boost, 12);
  }
  if (elevDiff < 0) return 0.7;
  return 1.0;
}

/**
 * Wind alignment factor used to shape the heuristic arrival envelope.
 */
function windFactor(dx, dy, windDeg, windSpeed) {
  const dir = normalize(dx, dy);
  if (dir.mag === 0) return 1;
  const w = windVector(windDeg);
  const dot = dir.x * w.x + dir.y * w.y;
  const speedScale = clamp(windSpeed / 25, 0, 2);
  return clamp(1 + 0.9 * speedScale * dot, 0.25, 2.4);
}

/**
 * Effective heuristic spread rate (meters per minute) for a target cell. Burn
 * magnitude itself comes from the demo seed-weight surrogate, not this function.
 */
function effectiveSpreadRate(originCell, cell, windDeg, windSpeed) {
  if (cell.x === originCell.x && cell.y === originCell.y) return Infinity;
  const fuelWeight = getFuelWeight(cell.fuel);
  if (fuelWeight <= 0) return 0;

  const dx = cell.x - originCell.x;
  const dy = cell.y - originCell.y;
  const distM = Math.hypot(dx, dy) * CELL_M;

  const baseMPerMin = 10;
  const sFactor = slopeFactor(originCell.elevation, cell.elevation, distM);
  const wFactor = windFactor(dx, dy, windDeg, windSpeed);
  const localSlopePenalty = 1 - clamp((cell.slopeDeg - 30) / 60, 0, 0.25);

  return baseMPerMin * fuelWeight * sFactor * wFactor * localSlopePenalty;
}

/**
 * Physics arrival envelope: how far the learned flame front can travel by `minutes`.
 */
function arrivalEnvelope(originCell, cell, windDeg, windSpeed, minutes) {
  if (cell.x === originCell.x && cell.y === originCell.y) return 1;
  if (getFuelWeight(cell.fuel) <= 0) return 0;

  const dx = cell.x - originCell.x;
  const dy = cell.y - originCell.y;
  const distM = Math.hypot(dx, dy) * CELL_M;
  const effectiveRate = effectiveSpreadRate(originCell, cell, windDeg, windSpeed);
  if (!(effectiveRate > 0)) return 0;

  const reachM = effectiveRate * minutes;
  if (reachM <= 0) return 0;

  const softness = Math.max(25, reachM * 0.22);
  return clamp(1 / (1 + Math.exp((distM - reachM) / softness)), 0, 1);
}

/**
 * Spatio-temporal hazard layer: estimated minutes until the physics front
 * reaches each cell (null when non-burnable or beyond the planning horizon).
 */
function buildArrivalGrid(baseGrid, origin, windDeg, windSpeed, minutes) {
  const size = baseGrid.length;
  const originCell = baseGrid[origin.y][origin.x];
  const horizon = Math.max(minutes + 120, 180);
  const grid = Array.from({ length: size }, () => Array(size).fill(null));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x === origin.x && y === origin.y) {
        grid[y][x] = 0;
        continue;
      }
      const cell = baseGrid[y][x];
      if (cell.fuel === 'water') continue;
      const rate = effectiveSpreadRate(originCell, cell, windDeg, windSpeed);
      if (!(rate > 0)) continue;
      const arrival = (Math.hypot(x - origin.x, y - origin.y) * CELL_M) / rate;
      if (Number.isFinite(arrival) && arrival <= horizon) {
        grid[y][x] = Math.round(arrival * 10) / 10;
      }
    }
  }
  return grid;
}

function isActiveFire(cell) {
  return cell.fireRisk >= 0.55;
}

function isSpottingFuel(fuel) {
  return fuel === 'eucalyptus' || fuel === 'grassland';
}

/**
 * Physics cone used to gate learned ember probabilities to realistic jump distances.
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

  const coneHalfAngle = 22 + clamp((windSpeed - 18) * 0.6, 0, 12);
  if (angleDeg > coneHalfAngle) return 0;

  const distT = (dist - 3) / 5;
  const angleT = angleDeg / coneHalfAngle;
  const fuelBoost = source.fuel === 'eucalyptus' ? 1.0 : 0.75;
  const windBoost = clamp((windSpeed - 18) / 20, 0.15, 1.0);

  return clamp(fuelBoost * windBoost * (1 - distT * 0.6) * (1 - angleT * 0.55), 0, 1);
}

/**
 * Demo ember spotting: seed-weight jump score, gated by a 3-9 cell spotting
 * cone so the surrogate cannot ignite arbitrary distant cells.
 */
function aiEmberContribution(heatmap, origin, cell, windDeg, windSpeed) {
  if (windSpeed <= 18 || !isSpottingFuel(cell.fuel)) return 0;

  const dx = cell.x - origin.x;
  const dy = cell.y - origin.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 3 || dist > 9) return 0;

  const dir = normalize(dx, dy);
  const w = windVector(windDeg);
  const alignment = clamp(dir.x * w.x + dir.y * w.y, -1, 1);
  if (alignment < 0.72) return 0;

  const learned = heatmap.ember?.[cell.y]?.[cell.x] ?? 0;
  const distanceFalloff = 1 - (dist - 3) / 10;
  const windBoost = clamp((windSpeed - 18) / 20, 0.15, 1.0);
  return clamp(learned * alignment * distanceFalloff * windBoost * 0.9, 0, 1);
}

/**
 * A cell is inside the steep V-shaped ravine / chimney if it has steep local slope
 * OR is flanked by steep walls on its east/west sides.
 */
function isInSteepRavine(grid, x, y) {
  const cell = grid[y][x];
  if (cell.slopeDeg > 18) return true;

  const left = x > 0 ? grid[y][x - 1] : null;
  const right = x < grid[0].length - 1 ? grid[y][x + 1] : null;
  const leftSteep = left && left.slopeDeg > 18;
  const rightSteep = right && right.slopeDeg > 18;

  if (leftSteep && rightSteep) return true;
  if (leftSteep && left.elevation - cell.elevation > 10) return true;
  if (rightSteep && right.elevation - cell.elevation > 10) return true;

  return false;
}

/**
 * Run AI-assisted spread simulation with full diagnostics.
 *
 * @param {Object} [options]
 * @param {boolean} [options.fogMode] - dense fog / smoke blocks visibility and grows uncertainty
 * @returns {{grid:Array, heatmap:object, modelTelemetry:object, arrivalGrid:Array}}
 */
export function simulateFireAI(baseGrid, fireOrigin, windDeg = 0, windSpeed = 15, minutes = 30, options = {}) {
  const size = baseGrid.length;
  if (!size || !baseGrid[0] || baseGrid[0].length !== size) {
    throw new Error('simulateFire expects a square 2D grid');
  }

  const ox = clamp(Math.round(fireOrigin?.x ?? 0), 0, size - 1);
  const oy = clamp(Math.round(fireOrigin?.y ?? 0), 0, size - 1);
  const originCell = baseGrid[oy][ox];
  const origin = { x: ox, y: oy };
  const fogMode = Boolean(options.fogMode);

  // One batched TFJS inference over all 1,600 digital-twin cells with the
  // demo seed-weight model, or reuse a thermal-feedback heatmap supplied by the
  // closed-loop scenario engine.
  const heatmap = options.precomputedHeatmap || predictFireGrid({
    grid: baseGrid,
    origin,
    windDeg,
    windSpeed,
    minutes,
    fogMode,
  });

  const next = baseGrid.map((row) =>
    row.map((cell) => ({
      ...cell,
      fireRisk: 0,
      emberRisk: 0,
      isTrap: false,
    })),
  );

  // Pass 1: demo surrogate burn score shaped by the simplified arrival envelope.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const base = baseGrid[y][x];
      const cell = next[y][x];
      const envelope = arrivalEnvelope(originCell, base, windDeg, windSpeed, minutes);
      const learnedBurn = heatmap.burn?.[y]?.[x] ?? 0.5;

      // Heuristic surrogate modulation; water / barriers still constrain spread.
      const aiModulation = 0.62 + learnedBurn * 0.55;
      cell.fireRisk = clamp(envelope * aiModulation, 0, 1);

      if (x === ox && y === oy) {
        cell.fireRisk = base.fuel === 'water' ? 0 : 1;
      }
      if (base.fuel === 'water') cell.fireRisk = 0;
      if (cell.fireRisk < 0.02) cell.fireRisk = 0;
    }
  }

  // Pass 2: learned ember spotting + physical spotting cone.
  const sources = [];
  if (windSpeed > 18) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const cell = next[y][x];
        if (isActiveFire(cell) && isSpottingFuel(cell.fuel)) sources.push(cell);
      }
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const base = baseGrid[y][x];
      const cell = next[y][x];

      if (base.fuel === 'water' || base.fuel === 'shola') {
        cell.emberRisk = 0;
        continue;
      }

      let maxProb = 0;
      for (let i = 0; i < sources.length; i++) {
        const learned = heatmap.ember?.[y]?.[x] ?? 0.5;
        const contribution = spottingContribution(sources[i], cell, windDeg, windSpeed) * (0.55 + learned * 0.75);
        if (contribution > maxProb) maxProb = contribution;
      }

      const learnedJump = aiEmberContribution(heatmap, origin, base, windDeg, windSpeed);
      if (learnedJump > maxProb) maxProb = learnedJump;

      cell.emberRisk = clamp(maxProb, 0, 1);
    }
  }

  // Pass 3: canyon "chimney" trap detector (unburned upslope ravine cells only).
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

      const upslopeOfFire = y < oy;
      const inRavine = isInSteepRavine(baseGrid, x, y);
      const threatened = cell.fireRisk > 0.12 || cell.emberRisk > 0.35;
      cell.isTrap = Boolean(upslopeOfFire && inRavine && threatened);
    }
  }

  const arrivalGrid = buildArrivalGrid(baseGrid, origin, windDeg, windSpeed, minutes);

  return {
    grid: next,
    heatmap,
    arrivalGrid,
    arrival_time_min: arrivalGrid,
    modelTelemetry: {
      source: heatmap.source,
      dataProvenance: 'SIMULATION',
      modelStatus: 'DEMO_MODEL',
      validatedOnNilgiris: false,
      confidence: null,
      confidenceLabel: 'NOT_CALIBRATED',
      inferenceMs: heatmap.inferenceMs,
      cells: size * size,
      fogMode,
      uncertaintyMean: heatmap.uncertaintyMean ?? 0,
      thermalFeedback: Boolean(options.precomputedHeatmap),
      calibration: heatmap.calibration || null,
    },
  };
}

/**
 * Backwards-compatible synchronous API used by the UI and test scripts.
 */
export function simulateFire(baseGrid, fireOrigin, windDeg = 0, windSpeed = 15, minutes = 30, options = {}) {
  return simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, minutes, options).grid;
}

export default simulateFire;
