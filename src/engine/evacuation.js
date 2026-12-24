/**
 * Shared evacuation assumptions used by routing, squad safety and deployment.
 *
 * All safety-critical timing values live here so the UI, safety router and
 * optimizers cannot drift apart. Fully deterministic and offline.
 */

import { CELL_SIZE_M } from '../utils/geoMapper.js';

export const FLAT_WALKING_SPEED_M_PER_MIN = 60;
export const DEFAULT_SAFETY_MARGIN_MIN = 10;
export const EVACUATION_CELL_SIZE_M = CELL_SIZE_M;

function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Slope-aware walking speed for a ranger carrying field equipment.
 * Flat ground is ~60 m/min; steep terrain slows the pace following a
 * Tobler-style exponential decay (normalised to 60 m/min at 0 degrees).
 *
 * @param {number} slopeDeg terrain slope in degrees
 * @returns {number} walking speed in metres per minute
 */
export function walkingSpeedMPerMin(slopeDeg = 0) {
  const slope = Math.min(Math.max(Math.abs(finiteNumber(slopeDeg, 0)), 0), 80);
  const grade = Math.tan((slope * Math.PI) / 180);
  return Math.max(
    FLAT_WALKING_SPEED_M_PER_MIN * 0.12,
    FLAT_WALKING_SPEED_M_PER_MIN * Math.exp(-3.5 * grade),
  );
}

/**
 * Sum real step distances along a grid path. Cardinal steps are 100 m,
 * diagonal steps are 100 * sqrt(2) m.
 *
 * @param {Array<[number, number]>} path
 * @param {number} [cellSizeM]
 * @returns {number} distance in metres
 */
export function pathDistanceMeters(path, cellSizeM = EVACUATION_CELL_SIZE_M) {
  if (!Array.isArray(path) || path.length < 2) return 0;
  const cell = finiteNumber(cellSizeM, EVACUATION_CELL_SIZE_M);
  let total = 0;
  for (let i = 1; i < path.length; i += 1) {
    const prev = path[i - 1];
    const cur = path[i];
    if (!Array.isArray(prev) || !Array.isArray(cur)) continue;
    const dx = finiteNumber(cur[0]) - finiteNumber(prev[0]);
    const dy = finiteNumber(cur[1]) - finiteNumber(prev[1]);
    total += Math.hypot(dx, dy) * cell;
  }
  return total;
}

function cellSlope(grid, x, y) {
  const cell = grid?.[y]?.[x];
  return finiteNumber(cell?.slopeDeg, 0);
}

/**
 * Compute cumulative evacuation time for each cell in a path.
 * Speed is derived from terrain slope of the traversed segment endpoints.
 *
 * @param {Array<[number, number]>} path
 * @param {Array<Array<object>>} grid
 * @param {{ walkingSpeedMPerMin?: number, cellSizeM?: number }} [options]
 */
export function evacuationTimingForPath(path, grid, options = {}) {
  const points = Array.isArray(path) ? path : [];
  const cell = finiteNumber(options.cellSizeM, EVACUATION_CELL_SIZE_M);
  const override = Number(options.walkingSpeedMPerMin);
  const fixedSpeed = Number.isFinite(override) && override > 0 ? override : null;

  const cumulativeMinutes = points.length ? [0] : [];
  let totalMinutes = 0;
  let distanceMeters = 0;

  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const cur = points[i];
    const dx = finiteNumber(cur?.[0]) - finiteNumber(prev?.[0]);
    const dy = finiteNumber(cur?.[1]) - finiteNumber(prev?.[1]);
    const stepDistance = Math.hypot(dx, dy) * cell;
    const slope =
      (cellSlope(grid, finiteNumber(prev?.[0]), finiteNumber(prev?.[1])) +
        cellSlope(grid, finiteNumber(cur?.[0]), finiteNumber(cur?.[1]))) /
      2;
    const speed = fixedSpeed ?? walkingSpeedMPerMin(slope);
    distanceMeters += stepDistance;
    totalMinutes += speed > 0 ? stepDistance / speed : Infinity;
    cumulativeMinutes.push(totalMinutes);
  }

  return {
    distanceMeters,
    totalMinutes: Number.isFinite(totalMinutes) ? totalMinutes : null,
    cumulativeMinutes,
  };
}

export default {
  FLAT_WALKING_SPEED_M_PER_MIN,
  DEFAULT_SAFETY_MARGIN_MIN,
  EVACUATION_CELL_SIZE_M,
  walkingSpeedMPerMin,
  pathDistanceMeters,
  evacuationTimingForPath,
};
