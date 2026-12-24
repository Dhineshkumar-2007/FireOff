/**
 * Cost-Weighted A* Safe Escape Pathfinding
 *
 * 8-directional A* over a 40x40 Nilgiri grid (100m/cell).
 * Routes from ranger position to nearest safe_exit; falls back to water
 * if no safe_exit is reachable.
 *
 * Safety rules:
 * - Shared slope-aware walking speed (~60 m/min flat).
 * - Real summed path distance (100 m cardinal, ~141 m diagonal).
 * - Fire arrival is checked at every cell along the route with a configurable
 *   safety margin (default 10 minutes).
 * - SAFE is only reported for a verified route to a safe_exit whose every
 *   cell clears the hazard margin. Water fallback and no-route outcomes are
 *   never SAFE.
 */

import {
  DEFAULT_SAFETY_MARGIN_MIN,
  EVACUATION_CELL_SIZE_M,
  FLAT_WALKING_SPEED_M_PER_MIN,
  evacuationTimingForPath,
  pathDistanceMeters,
  walkingSpeedMPerMin,
} from './evacuation.js';

export {
  DEFAULT_SAFETY_MARGIN_MIN,
  FLAT_WALKING_SPEED_M_PER_MIN,
  evacuationTimingForPath,
  pathDistanceMeters,
  walkingSpeedMPerMin,
};

const CELL_M = EVACUATION_CELL_SIZE_M;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function inBounds(grid, x, y) {
  return y >= 0 && y < grid.length && x >= 0 && x < (grid[0]?.length ?? 0);
}

function cellAt(grid, x, y) {
  if (!inBounds(grid, x, y)) return null;
  return grid[y][x];
}

function isSafeExit(cell) {
  return cell?.fuel === 'safe_exit';
}

function isWater(cell) {
  return cell?.fuel === 'water';
}

function isPassable(cell) {
  if (!cell) return false;
  return !(cell.fireRisk > 0.6);
}

function stepBaseCost(dx, dy) {
  return dx === 0 || dy === 0 ? 1.0 : 1.414;
}

/**
 * Dynamic traversal cost for entering `to` from `from`.
 * Returns Infinity for impassable cells.
 */
function traversalCost(from, to, dx, dy) {
  if (!to || !from) return Infinity;
  if (to.fireRisk > 0.6) return Infinity;

  let cost = stepBaseCost(dx, dy);

  // Water attracts escape route toward water barriers/refill points.
  if (to.fuel === 'water') {
    cost = 0.5 * (dx === 0 || dy === 0 ? 1.0 : 1.414);
  }

  // Uphill penalty when climbing steeply (prefer downhill/contour retreats).
  const elevDiff = to.elevation - from.elevation;
  if (elevDiff > 0) {
    cost += elevDiff * 0.05;
  }

  // Ember risk penalty.
  if (to.emberRisk > 0.35) {
    cost += 60;
  }

  // Canyon/chimney trap penalty (avoidable but very costly).
  if (to.isTrap === true) {
    cost += 500;
  }

  return cost;
}

function heuristic(a, b) {
  // Water cells can lower cardinal traversal cost to 0.5, so scale octile
  // distance by the minimum edge cost to keep A* admissible and optimal.
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const dMin = Math.min(dx, dy);
  const dMax = Math.max(dx, dy);
  return 0.5 * (dMax - dMin + 1.414 * dMin);
}

function reconstructPath(cameFrom, endKey) {
  const path = [];
  let cur = endKey;
  while (cur) {
    const [xStr, yStr] = cur.split(',');
    path.push([Number(xStr), Number(yStr)]);
    cur = cameFrom.get(cur);
  }
  path.reverse();
  return path;
}

function keyOf(x, y) {
  return `${x},${y}`;
}

function nearestTargetDistance(x, y, targets) {
  let best = Infinity;
  for (const t of targets) {
    const d = heuristic({ x, y }, t);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Run A* to nearest of the given target cells.
 * Returns null if no target is reachable.
 */
function astarToTargets(grid, start, targets, targetType) {
  if (!targets.length) return null;

  const startCell = cellAt(grid, start.x, start.y);
  if (!startCell) return null;

  const targetKeys = new Set(targets.map((t) => keyOf(t.x, t.y)));

  // If already on a target, return trivial path.
  const startKey = keyOf(start.x, start.y);
  if (targetKeys.has(startKey)) {
    return {
      path: [[start.x, start.y]],
      targetType,
      target: { x: start.x, y: start.y },
    };
  }

  const open = [];
  const cameFrom = new Map();
  const gScore = new Map();
  const closed = new Set();

  gScore.set(startKey, 0);
  open.push({
    x: start.x,
    y: start.y,
    f: nearestTargetDistance(start.x, start.y, targets),
    g: 0,
  });

  const dirs = [
    { dx: 1, dy: 0 },
    { dx: -1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: 0, dy: -1 },
    { dx: 1, dy: 1 },
    { dx: 1, dy: -1 },
    { dx: -1, dy: 1 },
    { dx: -1, dy: -1 },
  ];

  while (open.length > 0) {
    // Pick node with lowest f (small open list, linear scan is fine and deterministic).
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      const a = open[i];
      const b = open[bestIdx];
      if (a.f < b.f || (a.f === b.f && a.g < b.g)) {
        bestIdx = i;
      }
    }
    const current = open.splice(bestIdx, 1)[0];
    const cKey = keyOf(current.x, current.y);

    if (closed.has(cKey)) continue;
    closed.add(cKey);

    if (targetKeys.has(cKey)) {
      return {
        path: reconstructPath(cameFrom, cKey),
        targetType,
        target: { x: current.x, y: current.y },
      };
    }

    const currentCell = cellAt(grid, current.x, current.y);
    if (!currentCell) continue;

    for (const { dx, dy } of dirs) {
      const nx = current.x + dx;
      const ny = current.y + dy;
      if (!inBounds(grid, nx, ny)) continue;

      const nKey = keyOf(nx, ny);
      if (closed.has(nKey)) continue;

      const neighbor = grid[ny][nx];
      if (!isPassable(neighbor)) continue;

      // Prevent diagonal corner-cutting through impassable cells.
      if (dx !== 0 && dy !== 0) {
        const adjA = cellAt(grid, current.x + dx, current.y);
        const adjB = cellAt(grid, current.x, current.y + dy);
        if (!isPassable(adjA) || !isPassable(adjB)) continue;
      }

      const moveCost = traversalCost(currentCell, neighbor, dx, dy);
      if (!Number.isFinite(moveCost)) continue;

      const tentativeG = (gScore.get(cKey) ?? Infinity) + moveCost;
      if (tentativeG >= (gScore.get(nKey) ?? Infinity)) continue;

      cameFrom.set(nKey, cKey);
      gScore.set(nKey, tentativeG);
      const f = tentativeG + nearestTargetDistance(nx, ny, targets);
      open.push({ x: nx, y: ny, g: tentativeG, f });
    }
  }

  return null;
}

/** Find a terrain-aware walkable route between two grid cells. */
export function findWalkablePath(grid, start, target) {
  const size = grid?.length ?? 0;
  if (!size || !start || !target) return [];
  const boundedStart = {
    x: clamp(Math.round(start.x), 0, size - 1),
    y: clamp(Math.round(start.y), 0, size - 1),
  };
  const boundedTarget = {
    x: clamp(Math.round(target.x), 0, size - 1),
    y: clamp(Math.round(target.y), 0, size - 1),
  };
  const result = astarToTargets(
    grid,
    boundedStart,
    [boundedTarget],
    'waypoint',
  );
  return result?.path || [];
}

function collectTargets(grid, predicate) {
  const targets = [];
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      if (predicate(grid[y][x], x, y)) targets.push({ x, y });
    }
  }
  return targets;
}

function computeBearingDeg(from, to) {
  if (!to || (from.x === to.x && from.y === to.y)) return 0;
  const dx = to.x - from.x;
  const dy = to.y - from.y; // grid y increases southward
  // Compass bearing: 0 = North (up, -y), 90 = East (+x), 180 = South (+y), 270 = West (-x)
  const bearing = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return (bearing + 360) % 360;
}

function computeLocalAlertLevel(grid, rangerPos) {
  const { x, y } = rangerPos;
  const current = cellAt(grid, x, y);
  if (!current) return 'TRAP';

  // TRAP if current cell or immediate neighbor has isTrap === true or fireRisk > 0.5
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const c = cellAt(grid, x + dx, y + dy);
      if (!c) continue;
      if (c.isTrap === true || c.fireRisk > 0.5) {
        return 'TRAP';
      }
    }
  }

  // WARNING if emberRisk > 0.35 or fireRisk > 0.25 nearby (immediate neighborhood)
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const c = cellAt(grid, x + dx, y + dy);
      if (!c) continue;
      if (c.emberRisk > 0.35 || c.fireRisk > 0.25) {
        return 'WARNING';
      }
    }
  }

  return 'SAFE';
}

function round1(value) {
  return Math.round(Number(value) * 10) / 10;
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

/**
 * Evaluate the hazard arrival margin at every cell along a path.
 * `null` in the arrival grid means no modelled arrival inside the planning
 * horizon (or non-burnable), so it does not reduce the margin. A route is
 * SAFE only when at least one finite arrival was evaluated and every finite
 * cell arrival leaves at least `safetyMarginMin` minutes after the ranger
 * reaches that cell.
 */
function assessPathHazard(path, cumulativeMinutes, hazardArrivalGrid, safetyMarginMin) {
  let sawFiniteArrival = false;
  let worstMargin = Infinity;
  let worstCell = null;
  let destinationArrival = null;

  for (let i = 0; i < path.length; i += 1) {
    const [x, y] = path[i];
    const raw = hazardArrivalGrid?.[y]?.[x];
    const arrival = raw === null || raw === undefined ? null : Number(raw);
    const finiteArrival = Number.isFinite(arrival) ? arrival : null;
    if (i === path.length - 1) destinationArrival = finiteArrival;
    if (finiteArrival === null) continue;

    sawFiniteArrival = true;
    const reachTime = Number.isFinite(cumulativeMinutes?.[i]) ? cumulativeMinutes[i] : 0;
    const margin = finiteArrival - reachTime;
    if (margin < worstMargin) {
      worstMargin = margin;
      worstCell = { x, y, arrivalMinutes: finiteArrival, reachMinutes: round2(reachTime) };
    }
  }

  let safetyStatus = 'UNKNOWN';
  if (sawFiniteArrival) {
    if (worstMargin <= 0) safetyStatus = 'UNSAFE';
    else if (worstMargin < safetyMarginMin) safetyStatus = 'WARNING';
    else safetyStatus = 'SAFE';
  }

  return {
    safetyStatus,
    safetyMarginMinutes: sawFiniteArrival ? round2(worstMargin) : null,
    estimatedFireArrivalMinutes: destinationArrival,
    worstCell,
  };
}

function evaluateRouteSafety({
  path,
  grid,
  targetType,
  hazardArrivalGrid,
  walkingSpeedMPerMinOverride = null,
  safetyMarginMin = DEFAULT_SAFETY_MARGIN_MIN,
}) {
  const timing = evacuationTimingForPath(path, grid, {
    walkingSpeedMPerMin: walkingSpeedMPerMinOverride,
  });
  const distanceMeters = pathDistanceMeters(path, CELL_M);
  const estimatedEvacuationTimeMinutes =
    timing.totalMinutes === null ? null : round2(timing.totalMinutes);

  if (!hazardArrivalGrid || !Array.isArray(path) || !path.length) {
    return {
      safetyStatus: 'UNKNOWN',
      safetyMarginMinutes: null,
      estimatedEvacuationTimeMinutes,
      estimatedFireArrivalMinutes: null,
      cumulativeMinutes: timing.cumulativeMinutes,
      distanceMeters,
      worstCell: null,
    };
  }

  const hazard = assessPathHazard(
    path,
    timing.cumulativeMinutes,
    hazardArrivalGrid,
    safetyMarginMin,
  );

  // Only safe_exit is a verified escape destination. Water is a secondary
  // refuge and no-route is never verified, so neither may report SAFE.
  let safetyStatus = hazard.safetyStatus;
  if (targetType !== 'safe_exit' && safetyStatus === 'SAFE') {
    safetyStatus = 'WARNING';
  }

  return {
    safetyStatus,
    safetyMarginMinutes: hazard.safetyMarginMinutes,
    estimatedEvacuationTimeMinutes,
    estimatedFireArrivalMinutes: hazard.estimatedFireArrivalMinutes,
    cumulativeMinutes: timing.cumulativeMinutes,
    distanceMeters,
    worstCell: hazard.worstCell,
  };
}

function resolveWalkingSpeedOverride(options) {
  const speed = Number(options?.walkingSpeedMPerMin);
  return Number.isFinite(speed) && speed > 0 ? speed : null;
}

function resolveSafetyMargin(options) {
  const margin = Number(options?.safetyMarginMin);
  return Number.isFinite(margin) && margin >= 0 ? margin : DEFAULT_SAFETY_MARGIN_MIN;
}

function nonSafeAlert(alertLevel) {
  if (alertLevel === 'TRAP') return 'TRAP';
  return 'WARNING';
}

/**
 * Find the safest/nearest escape route for a ranger.
 *
 * @param {Array<Array<object>>} grid - 40x40 grid (from createNilgiriGrid/simulateFire)
 * @param {{x:number,y:number}} rangerPos - ranger position
 * @param {Object} [options]
 * @param {number} [options.walkingSpeedMPerMin] - optional fixed speed override
 * @param {number} [options.safetyMarginMin] - safety margin in minutes
 * @param {Array<Array<number|null>>} [options.hazardArrivalGrid] - estimated fire arrival
 *   minutes per cell (from simulation arrival_time_min). null = not modelled within horizon.
 * @returns {{ path: Array<[number,number]>, nextBearing: number, distanceMeters: number, alertLevel: 'SAFE'|'WARNING'|'TRAP', targetType: 'safe_exit'|'water'|'none', estimatedEvacuationTimeMinutes: number|null, estimatedFireArrivalMinutes: number|null, safetyStatus: 'SAFE'|'WARNING'|'UNSAFE'|'UNKNOWN', safetyMarginMinutes: number|null }}
 */
export function findSafeRoute(grid, rangerPos, options = {}) {
  const size = grid?.length ?? 0;
  const start = {
    x: clamp(Math.round(rangerPos?.x ?? 0), 0, Math.max(0, size - 1)),
    y: clamp(Math.round(rangerPos?.y ?? 0), 0, Math.max(0, size - 1)),
  };

  const walkingSpeedOverride = resolveWalkingSpeedOverride(options);
  const safetyMargin = resolveSafetyMargin(options);
  const hazardArrivalGrid = options.hazardArrivalGrid || null;

  const startCell = cellAt(grid, start.x, start.y);
  const safeExits = collectTargets(grid, (c) => isSafeExit(c));
  const waterCells = collectTargets(grid, (c) => isWater(c));

  // Prefer nearest safe_exit. If none reachable, fall back to nearest water.
  // Water is treated as a secondary refuge — only safe_exit is a verified destination.
  let result = astarToTargets(grid, start, safeExits, 'safe_exit');
  if (!result) {
    result = astarToTargets(grid, start, waterCells, 'water');
  }

  // Fallback: no reachable target — stay put, report UNKNOWN safety and never SAFE.
  if (!result) {
    const localAlert = computeLocalAlertLevel(grid, start);
    return {
      path: [[start.x, start.y]],
      nextBearing: 0,
      distanceMeters: 0,
      alertLevel: nonSafeAlert(localAlert),
      targetType: 'none',
      estimatedEvacuationTimeMinutes: null,
      estimatedFireArrivalMinutes: null,
      safetyStatus: 'UNKNOWN',
      safetyMarginMinutes: null,
      cumulativeMinutes: [0],
      verified: false,
      worstCell: null,
    };
  }

  const path = result.path;
  const nextWaypoint = path.length > 1 ? { x: path[1][0], y: path[1][1] } : { x: start.x, y: start.y };
  const nextBearing = Math.round(computeBearingDeg(start, nextWaypoint) * 100) / 100;
  const localAlert = computeLocalAlertLevel(grid, start);

  const assessed = evaluateRouteSafety({
    path,
    grid,
    targetType: result.targetType,
    hazardArrivalGrid,
    walkingSpeedMPerMinOverride: walkingSpeedOverride,
    safetyMarginMin: safetyMargin,
  });

  // If the ranger is standing in active fire, force TRAP alert level.
  let alertLevel;
  if (startCell && startCell.fireRisk > 0.6) {
    alertLevel = 'TRAP';
  } else if (localAlert === 'TRAP') {
    alertLevel = 'TRAP';
  } else if (assessed.safetyStatus === 'SAFE' && result.targetType === 'safe_exit') {
    alertLevel = localAlert === 'WARNING' ? 'WARNING' : 'SAFE';
  } else {
    alertLevel = 'WARNING';
  }

  return {
    path,
    nextBearing,
    distanceMeters: round1(assessed.distanceMeters),
    alertLevel,
    targetType: result.targetType,
    estimatedEvacuationTimeMinutes: assessed.estimatedEvacuationTimeMinutes,
    estimatedFireArrivalMinutes: assessed.estimatedFireArrivalMinutes,
    safetyStatus: assessed.safetyStatus,
    safetyMarginMinutes: assessed.safetyMarginMinutes,
    cumulativeMinutes: assessed.cumulativeMinutes,
    verified: assessed.safetyStatus === 'SAFE' && result.targetType === 'safe_exit',
    worstCell: assessed.worstCell,
  };
}

function cumulativeFromRoute(routeResult, path, timing, options) {
  if (
    Array.isArray(routeResult?.cumulativeMinutes) &&
    routeResult.cumulativeMinutes.length === path.length &&
    !resolveWalkingSpeedOverride(options)
  ) {
    return routeResult.cumulativeMinutes;
  }
  if (options.grid) {
    return evacuationTimingForPath(path, options.grid, {
      walkingSpeedMPerMin: resolveWalkingSpeedOverride(options),
    }).cumulativeMinutes;
  }
  // Fall back to proportional distance along the path at the route's average pace.
  const timingFallback = evacuationTimingForPath(path, null, {
    walkingSpeedMPerMin: resolveWalkingSpeedOverride(options),
  });
  return timingFallback.cumulativeMinutes;
}

/**
 * Assess the safety of a previously computed route using time-aware comparison.
 * Checks fire arrival at every cell along the route with the configured margin.
 *
 * @param {Object} routeResult - output of findSafeRoute
 * @param {Object} [options]
 * @param {Array<Array<object>>} [options.grid] - terrain grid for slope-aware timing
 * @param {number} [options.walkingSpeedMPerMin]
 * @param {number} [options.safetyMarginMin]
 * @param {Array<Array<number|null>>} [options.hazardArrivalGrid]
 * @returns {{ safetyStatus: 'SAFE'|'WARNING'|'UNSAFE'|'UNKNOWN', safetyMarginMinutes: number|null, estimatedEvacuationTimeMinutes: number|null, estimatedFireArrivalMinutes: number|null }}
 */
export function assessRouteSafety(routeResult, options = {}) {
  const path = Array.isArray(routeResult?.path) && routeResult.path.length
    ? routeResult.path
    : null;
  const safetyMargin = resolveSafetyMargin(options);
  const hazardArrivalGrid = options.hazardArrivalGrid || null;

  if (!path) {
    return {
      safetyStatus: 'UNKNOWN',
      safetyMarginMinutes: null,
      estimatedEvacuationTimeMinutes: null,
      estimatedFireArrivalMinutes: null,
    };
  }

  const timing = options.grid
    ? evacuationTimingForPath(path, options.grid, {
        walkingSpeedMPerMin: resolveWalkingSpeedOverride(options),
      })
    : evacuationTimingForPath(path, null, {
        walkingSpeedMPerMin: resolveWalkingSpeedOverride(options),
      });
  const cumulativeMinutes = cumulativeFromRoute(routeResult, path, timing, options);
  const distanceMeters = pathDistanceMeters(path, CELL_M);
  const estimatedEvacuationTimeMinutes =
    timing.totalMinutes === null ? null : round2(timing.totalMinutes);
  const estimatedFireArrivalMinutes =
    routeResult?.estimatedFireArrivalMinutes ?? null;

  if (!hazardArrivalGrid) {
    return {
      safetyStatus: 'UNKNOWN',
      safetyMarginMinutes: null,
      estimatedEvacuationTimeMinutes,
      estimatedFireArrivalMinutes: null,
    };
  }

  const hazard = assessPathHazard(path, cumulativeMinutes, hazardArrivalGrid, safetyMargin);
  let safetyStatus = hazard.safetyStatus;
  if (
    routeResult?.targetType &&
    routeResult.targetType !== 'safe_exit' &&
    safetyStatus === 'SAFE'
  ) {
    safetyStatus = 'WARNING';
  }

  return {
    safetyStatus,
    safetyMarginMinutes: hazard.safetyMarginMinutes,
    estimatedEvacuationTimeMinutes,
    estimatedFireArrivalMinutes:
      hazard.estimatedFireArrivalMinutes ?? estimatedFireArrivalMinutes,
  };
}
