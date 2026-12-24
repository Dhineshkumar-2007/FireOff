/**
 * [LOCAL DIGITAL-TWIN FALLBACK] Rothermel-form surface spread scenario.
 *
 * PROVENANCE: SIMULATION only. The browser uses a Rothermel (1972)-form
 * reaction/propagating-flux calculation with representative, uncalibrated fuel
 * class assumptions, SRTM-derived elevation/slope, wind and estimated fuel
 * moisture. It is not a validated FARSITE/Rothermel implementation and must not
 * be treated as operational fire-behaviour guidance. A seed-weight demo MLP is
 * retained for uncertainty and spotting diagnostics, not as the spread-rate
 * calculation. The backend simulator remains a separate simplified model.
 */

import { predictFireGrid } from '../ai/fireSpreadModel.js';
import {
  estimateFuelMoisturePct,
  simulateRothermelArrivalGrid,
} from './rothermel.js';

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

/**
 * Spatio-temporal hazard layer: estimated minutes until the physics front
 * reaches each cell (null when non-burnable or beyond the planning horizon).
 */
function buildArrivalGrid(baseGrid, origins, environment, horizonMinutes) {
  const result = simulateRothermelArrivalGrid(
    baseGrid,
    origins,
    environment,
    horizonMinutes,
  );
  return result.arrival.map((row) => row.map((value) => (
    Number.isFinite(value) ? Math.round(value * 10) / 10 : null
  )));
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
  const origin = { x: ox, y: oy };
  const ignitionOrigins = [origin, ...(options.additionalIgnitions || [])]
    .map((point) => ({
      x: clamp(Math.round(point?.x ?? ox), 0, size - 1),
      y: clamp(Math.round(point?.y ?? oy), 0, size - 1),
    }))
    .filter((point, index, list) => (
      list.findIndex((candidate) => candidate.x === point.x && candidate.y === point.y) === index
    ));
  const environment = {
    ...(options.environment || {}),
    windSpeed,
    windDeg,
  };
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
  const arrivalGrid = buildArrivalGrid(
    baseGrid,
    ignitionOrigins,
    environment,
    Math.max(minutes + 120, 180),
  );
  const ignitionKeys = new Set(ignitionOrigins.map((point) => `${point.x},${point.y}`));

  const next = baseGrid.map((row) =>
    row.map((cell) => ({
      ...cell,
      fireRisk: 0,
      emberRisk: 0,
      isTrap: false,
    })),
  );

  // Pass 1: Rothermel-form spread arrival drives the active and forecast fire front.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const base = baseGrid[y][x];
      const cell = next[y][x];
      const arrival = arrivalGrid[y][x];
      if (arrival === null || base.fuel === 'water' || base.fuel === 'safe_exit') continue;

      if (ignitionKeys.has(`${x},${y}`)) {
        cell.fireRisk = 1;
      } else if (arrival <= minutes) {
        const elapsedBurnMinutes = minutes - arrival;
        cell.fireRisk = clamp(0.66 + elapsedBurnMinutes / 360, 0.66, 1);
      } else {
        const leadMinutes = arrival - minutes;
        cell.fireRisk = clamp(0.48 * Math.exp(-leadMinutes / Math.max(15, minutes * 0.35)), 0, 0.48);
      }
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

      const upslopeOfFire = ignitionOrigins.some((point) => y < point.y);
      const inRavine = isInSteepRavine(baseGrid, x, y);
      const threatened = cell.fireRisk > 0.12 || cell.emberRisk > 0.35;
      cell.isTrap = Boolean(upslopeOfFire && inRavine && threatened);
    }
  }

  return {
    grid: next,
    heatmap,
    arrivalGrid,
    arrival_time_min: arrivalGrid,
    modelTelemetry: {
      source: heatmap.source,
      dataProvenance: 'SIMULATION',
      modelStatus: 'DEMO_MODEL',
      spreadModel: 'ROTHERMEL_FORM_UNCALIBRATED',
      fuelMoisturePct: estimateFuelMoisturePct(environment),
      ignitionCount: ignitionOrigins.length,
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
