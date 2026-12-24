/**
 * Rothermel (1972)-form surface-spread approximation for the local scenario
 * twin. Fuel-bed parameters below are representative class assumptions, not
 * measured Mudumalai fuel samples; results are therefore scenario estimates,
 * not calibrated or operational fire-behaviour predictions.
 */

const METRES_PER_FOOT = 0.3048;
const LB_PER_SQFT_PER_KG_PER_SQM = 0.204816;
const FT_PER_MIN_PER_KMH = 54.6807;
const PARTICLE_DENSITY_LB_FT3 = 32;
const CELL_SIZE_M = 100;

// Approximate single-fuel-bed parameters for locally modelled vegetation.
// A real deployment should replace these with measured fuel-model data.
export const ROTHERMEL_FUEL_MODELS = {
  eucalyptus: {
    fuelLoadKgM2: 0.85,
    bedDepthM: 0.8,
    surfaceAreaVolumeFtInv: 1800,
    moistureExtinction: 0.30,
    heatContentBtuLb: 8000,
  },
  grassland: {
    fuelLoadKgM2: 0.48,
    bedDepthM: 0.35,
    surfaceAreaVolumeFtInv: 2200,
    moistureExtinction: 0.25,
    heatContentBtuLb: 8000,
  },
  shola: {
    fuelLoadKgM2: 0.24,
    bedDepthM: 0.65,
    surfaceAreaVolumeFtInv: 1200,
    moistureExtinction: 0.40,
    heatContentBtuLb: 8000,
  },
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function finiteOr(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/** Derive a coarse dead-fuel moisture estimate from operator weather inputs. */
export function estimateFuelMoisturePct(environment = {}) {
  const supplied = Number(environment.fuelMoisturePct);
  if (Number.isFinite(supplied)) return clamp(supplied, 1, 60);

  const temperatureC = finiteOr(environment.temperatureC, 28);
  const relativeHumidity = clamp(finiteOr(environment.relativeHumidity, 40), 0, 100);
  const rainfallMm = Math.max(0, finiteOr(environment.rainfallMm, 0));
  const dryDays = Math.max(0, finiteOr(environment.dryDays, 5));
  return clamp(
    12 + relativeHumidity * 0.12 - Math.max(0, temperatureC - 20) * 0.18
      - Math.min(20, dryDays) * 0.18 + Math.min(30, rainfallMm) * 0.35,
    2,
    45,
  );
}

function moistureDamping(moistureFraction, extinctionFraction) {
  const ratio = clamp(moistureFraction / Math.max(0.01, extinctionFraction), 0, 1.5);
  return clamp(1 - 2.59 * ratio + 5.11 * ratio ** 2 - 3.52 * ratio ** 3, 0, 1);
}

function fuelBedState(fuel, environment) {
  const model = ROTHERMEL_FUEL_MODELS[fuel];
  if (!model) return null;

  const fuelLoadLbFt2 = model.fuelLoadKgM2 * LB_PER_SQFT_PER_KG_PER_SQM;
  const depthFt = model.bedDepthM / METRES_PER_FOOT;
  const bulkDensity = fuelLoadLbFt2 / depthFt;
  const packingRatio = bulkDensity / PARTICLE_DENSITY_LB_FT3;
  const sigma = model.surfaceAreaVolumeFtInv;
  const betaOptimal = 3.348 * sigma ** -0.8189;
  const a = 133 * sigma ** -0.7913;
  const sigmaPower = sigma ** 1.5;
  const gammaMaximum = sigmaPower / (495 + 0.0594 * sigmaPower);
  const packingRatioRelative = clamp(packingRatio / betaOptimal, 1e-5, 5);
  const reactionVelocity = gammaMaximum * packingRatioRelative ** a
    * Math.exp(a * (1 - packingRatioRelative));
  const moistureFraction = estimateFuelMoisturePct(environment) / 100;
  const moistureFactor = moistureDamping(moistureFraction, model.moistureExtinction);
  const mineralDamping = 0.174 * (0.01 ** -0.19);
  const netFuelLoad = fuelLoadLbFt2 * (1 - 0.055);
  const reactionIntensity = reactionVelocity * netFuelLoad * model.heatContentBtuLb
    * moistureFactor * mineralDamping;
  const propagatingFlux = Math.exp((0.792 + 0.681 * Math.sqrt(sigma)) * (packingRatio + 0.1))
    / (192 + 0.2595 * sigma);
  const effectiveHeating = Math.exp(-138 / sigma);
  const heatOfPreignition = 250 + 1116 * moistureFraction;
  const heatSink = Math.max(1e-6, bulkDensity * effectiveHeating * heatOfPreignition);
  const noWindRateFtMin = reactionIntensity * propagatingFlux / heatSink;

  return { model, packingRatio, sigma, betaOptimal, noWindRateFtMin };
}

/**
 * Estimate directional spread rate (m/min) for one 8-neighbour cell transition.
 * This follows Rothermel's reaction/propagating-flux, wind and slope terms,
 * with a directional wind projection for head, flank and backing spread.
 */
export function rothermelSpreadRateMPerMin(fromCell, toCell, dx, dy, environment = {}) {
  const bed = fuelBedState(toCell?.fuel, environment);
  if (!bed || !fromCell || !toCell) return 0;

  const distanceCells = Math.hypot(dx, dy);
  if (!distanceCells) return 0;
  const distanceM = distanceCells * CELL_SIZE_M;
  const elevationGain = finiteOr(toCell.elevation, 0) - finiteOr(fromCell.elevation, 0);
  const uphillTangent = clamp(Math.max(0, elevationGain / distanceM), 0, 1.5);
  const slopeTerm = clamp(5.275 * bed.packingRatio ** -0.3 * uphillTangent ** 2, 0, 40);

  const windSpeedKmh = clamp(finiteOr(environment.windSpeed, 0), 0, 200);
  const windAdjustment = clamp(finiteOr(environment.windAdjustmentFactor, 0.25), 0, 1);
  const midflameWindFtMin = windSpeedKmh * FT_PER_MIN_PER_KMH * windAdjustment;
  const sigma = bed.sigma;
  const c = 7.47 * Math.exp(-0.133 * sigma ** 0.55);
  const b = 0.02526 * sigma ** 0.54;
  const e = 0.715 * Math.exp(-3.59e-4 * sigma);
  const windTerm = midflameWindFtMin > 0
    ? clamp(c * midflameWindFtMin ** b * (bed.packingRatio / bed.betaOptimal) ** -e, 0, 80)
    : 0;

  const windDeg = finiteOr(environment.windDeg, 0) * Math.PI / 180;
  const windX = Math.sin(windDeg);
  const windY = -Math.cos(windDeg);
  const stepLength = Math.hypot(dx, dy) || 1;
  const windAlignment = (dx * windX + dy * windY) / stepLength;
  const headRate = bed.noWindRateFtMin * (1 + slopeTerm + windTerm);
  const flankRate = bed.noWindRateFtMin * (1 + slopeTerm);
  const directionalRate = windAlignment >= 0
    ? flankRate + (headRate - flankRate) * windAlignment
    : flankRate / (1 + windTerm * Math.abs(windAlignment));

  return clamp(directionalRate * METRES_PER_FOOT, 0, 100);
}

class MinHeap {
  constructor() {
    this.items = [];
  }

  push(item) {
    const items = this.items;
    items.push(item);
    let index = items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (items[parent].time <= item.time) break;
      items[index] = items[parent];
      index = parent;
    }
    items[index] = item;
  }

  pop() {
    const items = this.items;
    if (!items.length) return null;
    const first = items[0];
    const last = items.pop();
    if (items.length && last) {
      let index = 0;
      while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        if (left >= items.length) break;
        const child = right < items.length && items[right].time < items[left].time ? right : left;
        if (items[child].time >= last.time) break;
        items[index] = items[child];
        index = child;
      }
      items[index] = last;
    }
    return first;
  }

  get length() {
    return this.items.length;
  }
}

/** Multi-source time-of-arrival surface spread on the terrain/fuel grid. */
export function simulateRothermelArrivalGrid(grid, ignitions, environment = {}, horizonMin = 240) {
  const height = grid?.length ?? 0;
  const width = grid?.[0]?.length ?? 0;
  const arrival = Array.from({ length: height }, () => Array(width).fill(Infinity));
  const heap = new MinHeap();
  const sourceCells = [];

  for (const point of ignitions || []) {
    const x = Math.round(Number(point?.x));
    const y = Math.round(Number(point?.y));
    if (!Number.isInteger(x) || !grid?.[y]?.[x] || !fuelBedState(grid[y][x].fuel, environment)) continue;
    if (arrival[y][x] === 0) continue;
    arrival[y][x] = 0;
    sourceCells.push({ x, y });
    heap.push({ x, y, time: 0 });
  }

  const dirs = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];
  const maxTime = Math.max(1, finiteOr(horizonMin, 240));

  while (heap.length) {
    const current = heap.pop();
    if (!current || current.time !== arrival[current.y][current.x]) continue;
    if (current.time > maxTime) continue;
    const fromCell = grid[current.y][current.x];

    for (const [dx, dy] of dirs) {
      const x = current.x + dx;
      const y = current.y + dy;
      const toCell = grid[y]?.[x];
      if (!toCell || !fuelBedState(toCell.fuel, environment)) continue;
      if (dx && dy) {
        const horizontal = grid[current.y]?.[x];
        const vertical = grid[y]?.[current.x];
        if (!horizontal || !vertical
          || !fuelBedState(horizontal.fuel, environment)
          || !fuelBedState(vertical.fuel, environment)) continue;
      }
      const rateMPerMin = rothermelSpreadRateMPerMin(fromCell, toCell, dx, dy, environment);
      if (!(rateMPerMin > 0)) continue;
      const travelMin = Math.hypot(dx, dy) * CELL_SIZE_M / rateMPerMin;
      const candidate = current.time + travelMin;
      if (candidate < arrival[y][x] && candidate <= maxTime) {
        arrival[y][x] = candidate;
        heap.push({ x, y, time: candidate });
      }
    }
  }

  return { arrival, sourceCells };
}

/**
 * Local scenario ignition-susceptibility score from fuel, SRTM-derived terrain,
 * and operator weather inputs. This is deliberately not presented as a
 * calibrated real-world occurrence probability.
 */
export function predictOccurrenceRiskGrid(grid, environment = {}) {
  const size = grid?.length ?? 0;
  const width = grid?.[0]?.length ?? 0;
  const moisture = estimateFuelMoisturePct(environment);
  const temperature = finiteOr(environment.temperatureC, 28);
  const humidity = clamp(finiteOr(environment.relativeHumidity, 40), 0, 100);
  const rainfall = Math.max(0, finiteOr(environment.rainfallMm, 0));
  const dryDays = Math.max(0, finiteOr(environment.dryDays, 5));
  const windSpeed = clamp(finiteOr(environment.windSpeed, 0), 0, 200);
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (const row of grid || []) {
    for (const cell of row || []) {
      const elevation = Number(cell?.elevation);
      if (!Number.isFinite(elevation)) continue;
      minElevation = Math.min(minElevation, elevation);
      maxElevation = Math.max(maxElevation, elevation);
    }
  }
  const elevationSpan = Math.max(1, maxElevation - minElevation);
  const dryness = clamp(1 - moisture / 45, 0, 1);
  const temperatureFactor = clamp((temperature - 10) / 35, 0, 1);
  const humidityPenalty = clamp(humidity / 100, 0, 1);
  const rainPenalty = clamp(rainfall / 25, 0, 1);
  const dryDaysFactor = clamp(dryDays / 30, 0, 1);
  const windFactor = clamp(windSpeed / 60, 0, 1);
  const riskGrid = Array.from({ length: size }, () => Array(width).fill(0));

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const cell = grid[y][x];
      const fuelScore = cell?.fuel === 'eucalyptus' ? 0.78
        : cell?.fuel === 'grassland' ? 0.62
          : cell?.fuel === 'shola' ? 0.24
            : 0;
      if (!fuelScore) continue;
      const slopeFactor = clamp((Number(cell.slopeDeg) || 0) / 45, 0, 1);
      const elevationFactor = Number.isFinite(Number(cell.elevation))
        ? clamp((Number(cell.elevation) - minElevation) / elevationSpan, 0, 1)
        : 0;
      const score = 0.04
        + fuelScore * 0.27
        + dryness * 0.24
        + temperatureFactor * 0.11
        + dryDaysFactor * 0.12
        + windFactor * 0.08
        + slopeFactor * 0.04
        + elevationFactor * 0.025
        - humidityPenalty * 0.08
        - rainPenalty * 0.14;
      riskGrid[y][x] = Math.round(clamp(score, 0, 0.95) * 1000) / 1000;
    }
  }
  return riskGrid;
}
