/**
 * [MEMBER 2] Cost-Weighted A* Safe Escape Pathfinding
 *
 * 8-directional A* over a 40x40 Nilgiri grid (100m/cell).
 * Routes from ranger position to nearest safe_exit; falls back to water
 * if no safe_exit is reachable.
 */

const CELL_M = 100;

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
  // Octile distance (admissible for 8-directional grid with diagonal cost 1.414).
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const dMin = Math.min(dx, dy);
  const dMax = Math.max(dx, dy);
  return dMax - dMin + 1.414 * dMin;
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

function computeAlertLevel(grid, rangerPos) {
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

/**
 * Walking speed assumption for evacuation time estimates (meters per minute).
 * Conservative field pace for a ranger carrying equipment through terrain.
 */
const EVACUATION_SPEED_M_PER_MIN = 400;

/**
 * Default safety margin (minutes) subtracted from available time before
 * declaring a route safe. The ranger must arrive at the destination at least
 * this many minutes before the hazard arrives.
 */
const DEFAULT_SAFETY_MARGIN_MIN = 10;

/**
 * Find the safest/nearest escape route for a ranger.
 *
 * @param {Array<Array<object>>} grid - 40x40 grid (from createNilgiriGrid/simulateFire)
 * @param {{x:number,y:number}} rangerPos - ranger position
 * @param {Object} [options]
 * @param {number} [options.walkingSpeedMPerMin] - override evacuation speed
 * @param {number} [options.safetyMarginMin] - safety margin in minutes
 * @param {Array<Array<number|null>>} [options.hazardArrivalGrid] - estimated fire arrival
 *   minutes per cell (from simulation arrival_time_min). null = not yet reached.
 * @returns {{ path: Array<[number,number]>, nextBearing: number, distanceMeters: number, alertLevel: 'SAFE'|'WARNING'|'TRAP', targetType: 'safe_exit'|'water'|'none', estimatedEvacuationTimeMinutes: number|null, estimatedFireArrivalMinutes: number|null, safetyStatus: 'SAFE'|'WARNING'|'UNSAFE'|'UNKNOWN', safetyMarginMinutes: number|null }}
 */
export function findSafeRoute(grid, rangerPos, options = {}) {
  const size = grid?.length ?? 0;
  const start = {
    x: clamp(Math.round(rangerPos?.x ?? 0), 0, Math.max(0, size - 1)),
    y: clamp(Math.round(rangerPos?.y ?? 0), 0, Math.max(0, size - 1)),
  };

  const walkingSpeed = options.walkingSpeedMPerMin ?? EVACUATION_SPEED_M_PER_MIN;
  const safetyMargin = options.safetyMarginMin ?? DEFAULT_SAFETY_MARGIN_MIN;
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

  // Fallback: no reachable target — stay put, report UNKNOWN safety.
  if (!result) {
    const alertLevel = computeAlertLevel(grid, start);
    return {
      path: [[start.x, start.y]],
      nextBearing: 0,
      distanceMeters: 0,
      alertLevel,
      targetType: 'none',
      estimatedEvacuationTimeMinutes: null,
      estimatedFireArrivalMinutes: null,
      safetyStatus: 'UNKNOWN',
      safetyMarginMinutes: null,
    };
  }

  const path = result.path;
  const nextWaypoint = path.length > 1 ? { x: path[1][0], y: path[1][1] } : { x: start.x, y: start.y };
  const nextBearing = Math.round(computeBearingDeg(start, nextWaypoint) * 100) / 100;
  const distanceMeters = path.length * CELL_M;
  const alertLevel = computeAlertLevel(grid, start);

  // Estimated evacuation time = distance / walking speed.
  const estimatedEvacuationTimeMinutes =
    walkingSpeed > 0 ? distanceMeters / walkingSpeed : null;

  // Estimated fire arrival at the destination cell from the hazard grid.
  let estimatedFireArrivalMinutes = null;
  if (hazardArrivalGrid) {
    const [dx, dy] = result.path[result.path.length - 1];
    const destCell = cellAt(grid, dx, dy);
    const arrival = hazardArrivalGrid[dy]?.[dx] ?? null;
    estimatedFireArrivalMinutes = arrival === null || arrival === undefined ? null : arrival;
  }

  // Time-aware safety assessment.
  let safetyStatus = 'UNKNOWN';
  let safetyMarginMinutes = null;

  if (estimatedEvacuationTimeMinutes !== null && estimatedFireArrivalMinutes !== null) {
    safetyMarginMinutes = estimatedFireArrivalMinutes - estimatedEvacuationTimeMinutes;
    if (safetyMarginMinutes <= 0) {
      safetyStatus = 'UNSAFE';
    } else if (safetyMarginMinutes < safetyMargin) {
      safetyStatus = 'WARNING';
    } else {
      safetyStatus = 'SAFE';
    }
  } else if (estimatedFireArrivalMinutes === null && estimatedEvacuationTimeMinutes !== null) {
    // Hazard arrival data missing — cannot verify safety.
    safetyStatus = 'UNKNOWN';
  } else {
    safetyStatus = 'UNKNOWN';
  }

  // If the ranger is standing in active fire, force TRAP alert level.
  const forcedAlertLevel =
    startCell && startCell.fireRisk > 0.6 ? 'TRAP' : alertLevel;

  return {
    path,
    nextBearing,
    distanceMeters,
    alertLevel: forcedAlertLevel,
    targetType: result.targetType,
    estimatedEvacuationTimeMinutes,
    estimatedFireArrivalMinutes,
    safetyStatus,
    safetyMarginMinutes,
  };
}

/**
 * Assess the safety of a previously computed route using time-aware comparison.
 * Useful when the route was computed without hazard data and needs re-evaluation.
 *
 * @param {Object} routeResult - output of findSafeRoute
 * @param {Object} [options]
 * @param {number} [options.walkingSpeedMPerMin]
 * @param {number} [options.safetyMarginMin]
 * @param {Array<Array<number|null>>} [options.hazardArrivalGrid]
 * @returns {{ safetyStatus: 'SAFE'|'WARNING'|'UNSAFE'|'UNKNOWN', safetyMarginMinutes: number|null, estimatedEvacuationTimeMinutes: number|null, estimatedFireArrivalMinutes: number|null }}
 */
export function assessRouteSafety(routeResult, options = {}) {
  const walkingSpeed = options.walkingSpeedMPerMin ?? EVACUATION_SPEED_M_PER_MIN;
  const safetyMargin = options.safetyMarginMin ?? DEFAULT_SAFETY_MARGIN_MIN;
  const hazardArrivalGrid = options.hazardArrivalGrid || null;

  const distanceMeters = routeResult.distanceMeters ?? 0;
  const estimatedEvacuationTimeMinutes =
    walkingSpeed > 0 ? distanceMeters / walkingSpeed : null;

  let estimatedFireArrivalMinutes = null;
  if (hazardArrivalGrid && routeResult.path && routeResult.path.length > 0) {
    const [dx, dy] = routeResult.path[routeResult.path.length - 1];
    const arrival = hazardArrivalGrid[dy]?.[dx] ?? null;
    estimatedFireArrivalMinutes = arrival === null || arrival === undefined ? null : arrival;
  }

  let safetyStatus = 'UNKNOWN';
  let safetyMarginMinutes = null;

  if (estimatedEvacuationTimeMinutes !== null && estimatedFireArrivalMinutes !== null) {
    safetyMarginMinutes = estimatedFireArrivalMinutes - estimatedEvacuationTimeMinutes;
    if (safetyMarginMinutes <= 0) {
      safetyStatus = 'UNSAFE';
    } else if (safetyMarginMinutes < safetyMargin) {
      safetyStatus = 'WARNING';
    } else {
      safetyStatus = 'SAFE';
    }
  }

  return {
    safetyStatus,
    safetyMarginMinutes,
    estimatedEvacuationTimeMinutes,
    estimatedFireArrivalMinutes,
  };
}


