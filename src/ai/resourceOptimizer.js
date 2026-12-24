/**
 * [LOCAL SCENARIO HEURISTIC] Resource Deployment — Weighted-Sum Genetic Search
 *
 * runAiOptimizer(grid, fireHeatmap, availableSquads, waterTankers)
 *
 * NOTE ON NAMING: this is a single-objective weighted-sum genetic heuristic
 * (tournament selection, crossover, mutation over containment-line / tanker
 * genomes, 40 generations). It is NOT NSGA-II: there is no non-dominated
 * sorting or crowding-distance selection. It is a local SIMULATION planner;
 * the canonical safety-constrained allocator is the backend
 * `backend/app/optimization/allocator.py` + `route_safety.py`.
 *
 * Loss = EcologicalValueBurned*2 + FirelineCutEffort*1
 *      + CrewSlopeRisk*5 + WaterSupplyDistance*0.8 + LCES violations penalty
 *
 * Output remains compatible with the existing CommandPanel / Packet / HUD.
 */

import { findSafeRoute, findWalkablePath } from '../engine/safeRouter.js';
import { gridDistanceMeters, gridToLatLon } from '../utils/geoMapper.js';

export const SQUAD_ROSTER = [
  { id: 'Squad Alpha', role: 'Flank Attack', crew: 6, equipment: ['backpack sprayers', 'heat shields'] },
  { id: 'Squad Bravo', role: 'Firebreak Construction', crew: 5, equipment: ['brush cutters', 'rake hoes'] },
  { id: 'Squad Charlie', role: 'Water & Perimeter Support', crew: 4, equipment: ['water carriers', 'portable pump'] },
  { id: 'Squad Delta', role: 'Reserve / Relief', crew: 4, equipment: ['first aid', 'radio relay'] },
];

const GENERATIONS = 40;
const POPULATION_SIZE = 18;
const TOURNAMENT_SIZE = 3;
const MAX_FIRELINE_CELLS = 16;
const MIN_FIRELINE_CELLS = 6;
const MAX_SLOPE = 22;
const SECTORS = ['NW-FLANK', 'S-RIDGE', 'E-WATER', 'N-RESERVE'];

const ECOLOGICAL_VALUE = {
  shola: 3.2,
  water: 2.5,
  eucalyptus: 0.9,
  grassland: 0.6,
  safe_exit: 0.2,
};

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inBounds(grid, x, y) {
  return y >= 0 && y < grid.length && x >= 0 && x < (grid[0]?.length ?? 0);
}

function cellAt(grid, x, y) {
  return inBounds(grid, x, y) ? grid[y][x] : null;
}

function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function gridCells(grid, predicate = () => true) {
  const out = [];
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      const cell = grid[y][x];
      if (predicate(cell, x, y)) out.push({ x, y, cell });
    }
  }
  return out;
}

function isBarrier(cell) {
  return cell?.fuel === 'water' || cell?.fuel === 'shola';
}

function hasBarrierNeighbor(grid, x, y) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      if (isBarrier(cellAt(grid, x + dx, y + dy))) return true;
    }
  }
  return false;
}

function isUpslopeOfHeadFire(grid, x, y, cell) {
  if (cell.slopeDeg <= MAX_SLOPE) return false;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (dx === 0 && dy === 0) continue;
      const active = cellAt(grid, x + dx, y + dy);
      if (!active || active.fireRisk <= 0.6) continue;
      if (cell.elevation > active.elevation + 2) return true;
    }
  }
  return false;
}

function localHazard(grid, position) {
  const cell = cellAt(grid, position.x, position.y);
  if (!cell) return true;
  if (cell.isTrap || cell.fireRisk > 0.5) return true;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const n = cellAt(grid, position.x + dx, position.y + dy);
      if (n && (n.isTrap || n.fireRisk > 0.5)) return true;
    }
  }
  return false;
}

function inferOrigin(fireHeatmap, grid) {
  if (fireHeatmap?.fireOrigin) return fireHeatmap.fireOrigin;
  let best = { x: 20, y: 28, burn: -1 };
  const burn = fireHeatmap?.burn || [];
  for (let y = 0; y < burn.length; y++) {
    for (let x = 0; x < (burn[y]?.length ?? 0); x++) {
      const value = burn[y][x] ?? 0;
      if (value > best.burn) best = { x, y, burn: value };
    }
  }
  return { x: clamp(best.x, 0, grid.length - 1), y: clamp(best.y, 0, grid.length - 1) };
}

function buildFirelineCandidates(grid, heatmap, origin, uncertaintyGrid = null) {
  const band = { min: 0.15, max: 0.45 };
  let pool = gridCells(
    grid,
    (cell, x, y) => {
      const burn = heatmap?.burn?.[y]?.[x] ?? 0;
      return (
        burn >= band.min &&
        burn <= band.max &&
        cell.fireRisk <= 0.6 &&
        !cell.isTrap &&
        cell.slopeDeg <= MAX_SLOPE &&
        cell.fuel !== 'water' &&
        cell.fuel !== 'safe_exit' &&
        !isUpslopeOfHeadFire(grid, x, y, cell)
      );
    },
  );

  if (pool.length < 6) {
    pool = gridCells(
      grid,
      (cell, x, y) =>
        cell.fireRisk < 0.6 &&
        !cell.isTrap &&
        cell.slopeDeg <= MAX_SLOPE &&
        cell.fuel !== 'water' &&
        cell.fuel !== 'safe_exit' &&
        Math.hypot(x - origin.x, y - origin.y) < 18,
    );
  }

  return pool
    .map((item) => {
      const burn = heatmap?.burn?.[item.y]?.[item.x] ?? 0.3;
      const ember = heatmap?.ember?.[item.y]?.[item.x] ?? 0;
      const uncertainty = uncertaintyGrid?.[item.y]?.[item.x] ?? heatmap?.uncertainty?.[item.y]?.[item.x] ?? 0;
      const anchored = hasBarrierNeighbor(grid, item.x, item.y) || isBarrier(item.cell);
      const distance = Math.hypot(item.x - origin.x, item.y - origin.y);
      return {
        ...item,
        burn,
        ember,
        uncertainty,
        anchored,
        manualCut: !isBarrier(item.cell),
        score:
          item.cell.slopeDeg * 1.2 +
          ember * 25 +
          uncertainty * 14 +
          Math.abs(burn - 0.3) * 80 +
          distance * 0.35 -
          (anchored ? 18 : 0),
      };
    })
    .sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x)
    .slice(0, 90);
}

function isRoadAccessNode(grid, cell, x, y) {
  if (!cell) return false;
  if (cell.fuel === 'safe_exit') return true;
  // Accessible southern road corridor nodes (road ramp / tanker staging).
  return cell.fuel !== 'water' && y === grid.length - 3 && [4, 12, 20, 28, 35].includes(x);
}

function buildTankerPool(grid) {
  const pool = gridCells(
    grid,
    (cell, x, y) =>
      isRoadAccessNode(grid, cell, x, y) &&
      !cell.isTrap &&
      cell.fireRisk <= 0.6,
  );
  if (pool.length) return pool;
  const exits = gridCells(grid, (cell) => cell.fuel === 'safe_exit' && !cell.isTrap);
  if (exits.length) return exits;
  // Fallback road-access nodes on the southern ridge.
  return gridCells(grid, (cell, x, y) => y === grid.length - 3 && x % 8 === 4 && cell.fuel !== 'water');
}

function normaliseSquads(availableSquads) {
  if (Array.isArray(availableSquads)) {
    return availableSquads.map((squad, i) => {
      const template = SQUAD_ROSTER[i % SQUAD_ROSTER.length];
      const ordinal = i + 1;
      return {
        ...template,
        ...squad,
        id: squad?.id || (i < SQUAD_ROSTER.length ? template.id : `Field Unit ${ordinal}`),
      };
    });
  }
  const parsedCount = Number(availableSquads);
  const count = Number.isFinite(parsedCount) ? Math.max(0, Math.floor(parsedCount)) : 0;
  return Array.from({ length: count }, (_, i) => {
    const template = SQUAD_ROSTER[i % SQUAD_ROSTER.length];
    return {
      ...template,
      id: i < SQUAD_ROSTER.length ? template.id : `Field Unit ${i + 1}`,
    };
  });
}

function normaliseTankerCount(waterTankers, poolSize) {
  const requested = Array.isArray(waterTankers)
    ? waterTankers.length
    : Math.max(0, Math.floor(Number(waterTankers) || 0));
  return Math.min(requested, Math.max(0, poolSize));
}

function buildDeploymentPath(start, target, grid) {
  return findWalkablePath(grid, start, target);
}

function uniqueCells(indices, pool) {
  const used = new Set();
  const out = [];
  for (const index of indices) {
    const item = pool[index];
    if (!item) continue;
    const key = `${item.x},${item.y}`;
    if (used.has(key)) continue;
    used.add(key);
    out.push(item);
  }
  return out;
}

function randomGenome(ctx, rng) {
  const lineLength = MIN_FIRELINE_CELLS + Math.floor(rng() * (MAX_FIRELINE_CELLS - MIN_FIRELINE_CELLS + 1));
  const line = [];
  while (line.length < lineLength) {
    const candidate = Math.floor(rng() * ctx.candidates.length);
    if (!line.includes(candidate)) line.push(candidate);
  }

  const tankers = [];
  const tankerLimit = Math.min(ctx.tankerCount, ctx.tankerPool.length);
  const tankerLength = tankerLimit > 0 ? 1 + Math.floor(rng() * tankerLimit) : 0;
  while (tankers.length < tankerLength) {
    const candidate = Math.floor(rng() * ctx.tankerPool.length);
    if (!tankers.includes(candidate)) tankers.push(candidate);
  }

  return { line, tankers, sectorShift: Math.floor(rng() * lineLength) };
}

function evaluateGenome(genome, ctx) {
  const lineCells = uniqueCells(genome.line, ctx.candidates).slice(0, MAX_FIRELINE_CELLS);
  const tankerCells = uniqueCells(genome.tankers, ctx.tankerPool).slice(
    0,
    Math.min(ctx.tankerCount, ctx.tankerPool.length),
  );

  if (!lineCells.length || (ctx.tankerCount > 0 && !tankerCells.length)) {
    return { loss: 1e6, objectives: [1e5, 1e5, 1e5, 1e5], lineCells, tankerCells, invalid: true };
  }

  // Spatial indexing: pre-compute a 1D bitset lookup map of cells within Chebyshev distance 2
  // of any line cell, replacing O(K) some() with O(1) array lookup.
  const gridWidth = ctx.grid[0] ? ctx.grid[0].length : 0;
  const protectedMap = new Uint8Array(ctx.grid.length * gridWidth);
  lineCells.forEach((p) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ny = p.y + dy;
        const nx = p.x + dx;
        if (ny >= 0 && ny < ctx.grid.length && nx >= 0 && nx < ctx.grid[ny]?.length) {
          protectedMap[ny * gridWidth + nx] = 1;
        }
      }
    }
  });

  let ecologicalBurned = 0;
  let baselineBurned = 0;
  for (let y = 0; y < ctx.grid.length; y++) {
    const row = ctx.grid[y];
    const heatRow = ctx.heatmap?.burn?.[y];
    const rowOffset = y * gridWidth;

    for (let x = 0; x < row.length; x++) {
      const burn = heatRow?.[x] ?? 0;
      if (burn < 0.45) continue;

      const value = ECOLOGICAL_VALUE[row[x].fuel] ?? 0.5;
      const weighted = value * burn;
      baselineBurned += weighted;

      // O(1) lookup instead of O(K) search via protectedMap bitset
      if (!protectedMap[rowOffset + x]) ecologicalBurned += weighted;
    }
  }

  let cutEffort = 0;
  let crewSlopeRisk = 0;
  let waterSupplyDistance = 0;
  let lcesViolations = 0;

  lineCells.forEach((item) => {
    cutEffort += (1 + item.cell.slopeDeg / 15) * (item.anchored ? 0.65 : 1);
    if (item.cell.isTrap || item.cell.slopeDeg > MAX_SLOPE) lcesViolations += 1;
  });

  ctx.squads.forEach((squad, i) => {
    const target = lineCells[(i + genome.sectorShift) % lineCells.length];
    crewSlopeRisk += target.cell.slopeDeg / 12;
    if (target.cell.isTrap) crewSlopeRisk += 6;
    if (tankerCells.length) {
      const nearest = Math.min(
        ...tankerCells.map((t) => gridDistanceMeters(target, t, ctx.grid.length)),
      );
      waterSupplyDistance += nearest / 100;
    }
  });

  const objectives = [ecologicalBurned, cutEffort, crewSlopeRisk, waterSupplyDistance];
  const loss =
    ecologicalBurned * 2 +
    cutEffort * 1 +
    crewSlopeRisk * 5 +
    waterSupplyDistance * 0.8 +
    lcesViolations * 1000;

  return {
    loss,
    objectives,
    lineCells,
    tankerCells,
    ecologicalBurned,
    baselineBurned,
    hectaresSaved: Math.max(0, Math.round((baselineBurned - ecologicalBurned) * 1.6)),
    lcesViolations,
    invalid: false,
  };
}

function dominates(a, b) {
  const noWorse = a.every((v, i) => v <= b[i] + 1e-9);
  const strictlyBetter = a.some((v, i) => v < b[i] - 1e-9);
  return noWorse && strictlyBetter;
}

function paretoFrontSize(scored) {
  return scored.filter(
    (candidate) => !scored.some((other) => other !== candidate && dominates(other.objectives, candidate.objectives)),
  ).length;
}

function tournament(scored, rng) {
  let best = null;
  for (let i = 0; i < TOURNAMENT_SIZE; i++) {
    const pick = scored[Math.floor(rng() * scored.length)];
    if (!best || pick.loss < best.loss) best = pick;
  }
  return best;
}

function crossover(a, b, rng, ctx) {
  const cut = Math.max(2, Math.floor(a.line.length / 2));
  const line = [...new Set([...a.line.slice(0, cut), ...b.line.slice(cut)])];
  while (line.length < MIN_FIRELINE_CELLS) {
    line.push(Math.floor(rng() * ctx.candidates.length));
  }
  const tankers = [...new Set([...a.tankers.slice(0, 1), ...b.tankers])];
  while (tankers.length < 1) tankers.push(Math.floor(rng() * ctx.tankerPool.length));

  return {
    line: [...new Set(line)].slice(0, MAX_FIRELINE_CELLS),
    tankers: [...new Set(tankers)].slice(0, Math.min(ctx.tankerCount, ctx.tankerPool.length)),
    sectorShift: rng() > 0.5 ? a.sectorShift : b.sectorShift,
  };
}

function mutate(genome, ctx, rng) {
  const next = {
    line: [...genome.line],
    tankers: [...genome.tankers],
    sectorShift: genome.sectorShift,
  };

  if (rng() < 0.45 && next.line.length) {
    next.line[Math.floor(rng() * next.line.length)] = Math.floor(rng() * ctx.candidates.length);
  }
  if (rng() < 0.18 && next.line.length > MIN_FIRELINE_CELLS) {
    next.line.splice(Math.floor(rng() * next.line.length), 1);
  }
  if (rng() < 0.18 && next.line.length < MAX_FIRELINE_CELLS) {
    next.line.push(Math.floor(rng() * ctx.candidates.length));
  }
  if (rng() < 0.35 && next.tankers.length) {
    next.tankers[Math.floor(rng() * next.tankers.length)] = Math.floor(rng() * ctx.tankerPool.length);
  }
  if (rng() < 0.2) next.sectorShift = Math.floor(rng() * Math.max(1, next.line.length));

  next.line = [...new Set(next.line)].slice(0, MAX_FIRELINE_CELLS);
  next.tankers = [...new Set(next.tankers)].slice(0, Math.min(ctx.tankerCount, ctx.tankerPool.length));
  return next;
}

function nearestSupply(grid, position, tankers) {
  let water = null;
  let waterDistance = Infinity;
  for (const item of gridCells(grid, (cell) => cell.fuel === 'water' || cell.fuel === 'safe_exit')) {
    const distance = gridDistanceMeters(position, item, grid.length);
    if (distance < waterDistance) {
      waterDistance = distance;
      water = item;
    }
  }

  let tanker = null;
  let tankerDistance = Infinity;
  for (const t of tankers) {
    const distance = gridDistanceMeters(position, t, grid.length);
    if (distance < tankerDistance) {
      tankerDistance = distance;
      tanker = t;
    }
  }

  return {
    water,
    waterDistanceMeters: water ? Math.round(waterDistance) : 0,
    tanker,
    tankerDistanceMeters: tanker ? Math.round(tankerDistance) : 0,
  };
}

function escapeStatusFor(level) {
  if (level === 'SAFE') return 'CLEAR';
  if (level === 'WARNING') return 'CAUTION';
  if (level === 'TRAP') return 'CHECK';
  return 'UNVERIFIED';
}

function assignmentFromCandidate({
  squad,
  candidate,
  grid,
  origin,
  deploymentOrigin = origin,
  tankers,
  index,
  routeOptions = {},
}) {
  const position = { x: candidate.x, y: candidate.y };
  const route = findSafeRoute(grid, position, routeOptions);
  const supply = nearestSupply(grid, position, tankers);

  return {
    squadId: squad.id,
    task: squad.role,
    sector: index < SECTORS.length
      ? SECTORS[index]
      : `${SECTORS[index % SECTORS.length]}-${Math.floor(index / SECTORS.length) + 1}`,
    crew: squad.crew ?? 4,
    equipment: squad.equipment ?? [],
    position,
    positionLatLon: gridToLatLon(position.x, position.y, grid.length),
    targetCell: cellAt(grid, position.x, position.y),
    deploymentPath: candidate.deploymentPath ?? buildDeploymentPath(deploymentOrigin, position, grid),
    escapeRoute: route.path,
    safeEscapeRoute: route.path,
    escapeTargetType: route.targetType,
    nextBearing: route.nextBearing,
    escapeDistanceMeters: route.distanceMeters,
    escapeAlertLevel: route.alertLevel,
    escapeStatus: escapeStatusFor(route.alertLevel),
    safetyStatus: route.safetyStatus,
    estimatedFireArrivalMinutes: route.estimatedFireArrivalMinutes ?? null,
    estimatedEvacuationTimeMinutes: route.estimatedEvacuationTimeMinutes ?? null,
    safetyMarginMinutes: route.safetyMarginMinutes ?? null,
    waterDistanceMeters: supply.waterDistanceMeters,
    tankerDistanceMeters: supply.tankerDistanceMeters,
    assignedTanker: supply.tanker ? supply.tanker.name : null,
    nearestWaterCell: supply.water ? { x: supply.water.x, y: supply.water.y } : null,
    lcesBreach: route.alertLevel === 'TRAP' || localHazard(grid, position),
    containmentCells: [],
    containmentPercent: 0,
  };
}

function candidatePools({ grid, heatmap, fireline, origin, tankers, uncertaintyGrid = null }) {
  const uncertaintyAt = (x, y) =>
    uncertaintyGrid?.[y]?.[x] ?? heatmap?.uncertainty?.[y]?.[x] ?? 0;

  const flank = gridCells(
    grid,
    (cell, x, y) =>
      cell.fuel === 'eucalyptus' &&
      !localHazard(grid, { x, y }) &&
      cell.slopeDeg <= MAX_SLOPE &&
      (heatmap?.burn?.[y]?.[x] ?? 0) >= 0.08 &&
      (heatmap?.burn?.[y]?.[x] ?? 0) <= 0.6 &&
      Math.hypot(x - origin.x, y - origin.y) >= 2,
  )
    .map((item) => ({
      ...item,
      score:
        -(heatmap?.burn?.[item.y]?.[item.x] ?? 0) * 180 +
        Math.hypot(item.x - origin.x, item.y - origin.y) * 1.4 -
        uncertaintyAt(item.x, item.y) * 12,
    }))
    .sort((a, b) => a.score - b.score);

  const ridge = fireline
    .map((item) => ({
      ...item,
      score: item.cell.slopeDeg * 2 - item.cell.elevation * 0.1 + (item.anchored ? -10 : 0),
    }))
    .sort((a, b) => a.score - b.score);

  const support = gridCells(
    grid,
    (cell, x, y) =>
      (cell.fuel === 'water' || cell.fuel === 'safe_exit') &&
      !localHazard(grid, { x, y }) &&
      Math.hypot(x - origin.x, y - origin.y) >= 2 &&
      Math.hypot(x - origin.x, y - origin.y) <= 14,
  )
    .map((item) => {
      const tankerLink = tankers.length
        ? Math.min(...tankers.map((t) => gridDistanceMeters(item, t, grid.length)))
        : 0;
      return { ...item, score: Math.hypot(item.x - origin.x, item.y - origin.y) * 1.1 + tankerLink / 300 };
    })
    .sort((a, b) => a.score - b.score);

  const reserve = gridCells(
    grid,
    (cell) =>
      cell.fuel !== 'water' &&
      cell.fuel !== 'safe_exit' &&
      !cell.isTrap &&
      cell.slopeDeg <= MAX_SLOPE &&
      cell.fireRisk < 0.25,
  )
    .map((item) => ({
      ...item,
      score:
        Math.abs(Math.hypot(item.x - origin.x, item.y - origin.y) - 9) +
        item.cell.slopeDeg * 0.5 +
        uncertaintyAt(item.x, item.y) * 10,
    }))
    .sort((a, b) => a.score - b.score);

  return [flank, ridge, support, reserve];
}

function assignSquads({
  grid,
  heatmap,
  fireline,
  squads,
  origin,
  deploymentOrigin = origin,
  tankers,
  hazardArrivalGrid = null,
  uncertaintyGrid = null,
  routeOptions = {},
}) {
  const pools = candidatePools({ grid, heatmap, fireline, origin, tankers, uncertaintyGrid });
  const used = [];

  return squads.map((squad, index) => {
    const candidates = (pools[index % pools.length] || fireline).slice(0, 80);
    let chosen = null;
    let relaxedChoice = null;
    for (const item of candidates) {
      const position = { x: item.x, y: item.y };
      if (!used.every((placed) => chebyshev(placed, position) >= 2)) continue;
      const deploymentPath = buildDeploymentPath(deploymentOrigin, position, grid);
      if (!deploymentPath.length) continue;
      const option = { ...item, position, deploymentPath };
      if (!relaxedChoice) relaxedChoice = option;
      if (
        used.every((placed) => chebyshev(placed, position) >= 3) &&
        findSafeRoute(grid, position, routeOptions).alertLevel !== 'TRAP'
      ) {
        chosen = option;
        break;
      }
    }
    chosen ||= relaxedChoice || {
      x: clamp(origin.x - 4, 0, grid.length - 1),
      y: clamp(origin.y - 4, 0, grid.length - 1),
      cell: cellAt(grid, origin.x - 4, origin.y - 4),
    };

    const position = chosen.position || { x: chosen.x, y: chosen.y };
    used.push(position);
    const assignment = assignmentFromCandidate({
      squad,
      candidate: chosen,
      grid,
      origin,
      deploymentOrigin,
      tankers,
      index,
      routeOptions: { ...routeOptions, hazardArrivalGrid },
    });
    assignment.containmentCells = fireline
      .filter((p) => chebyshev(p, position) <= 8)
      .map((p) => ({ x: p.x, y: p.y }));
    assignment.containmentPercent = fireline.length
      ? Math.round((assignment.containmentCells.length / fireline.length) * 100)
      : 0;
    return assignment;
  });
}

/**
 * Weighted-sum genetic heuristic for containment and tanker placement
 * (deterministic PRNG; not NSGA-II).
 */
export function runAiOptimizer(grid, fireHeatmap, availableSquads, waterTankers, options = {}) {
  if (!Array.isArray(grid) || !grid.length) throw new Error('runAiOptimizer expects a populated grid');

  const origin = options.fireOrigin || inferOrigin(fireHeatmap, grid);
  const deploymentOrigin = options.deploymentOrigin || origin;
  const squads = normaliseSquads(availableSquads);
  const tankerPool = buildTankerPool(grid);
  const tankerCount = normaliseTankerCount(waterTankers, tankerPool.length);
  const uncertaintyGrid = options.uncertaintyGrid || fireHeatmap?.uncertainty || null;
  const hazardArrivalGrid = options.hazardArrivalGrid || null;
  const routeOptions = {
    hazardArrivalGrid,
    safetyMarginMin: options.safetyMarginMin ?? 10,
  };
  if (Number.isFinite(Number(options.walkingSpeedMPerMin)) && Number(options.walkingSpeedMPerMin) > 0) {
    routeOptions.walkingSpeedMPerMin = Number(options.walkingSpeedMPerMin);
  }
  const candidates = buildFirelineCandidates(grid, fireHeatmap, origin, uncertaintyGrid);
  const context = { grid, heatmap: fireHeatmap, candidates, tankerPool, tankerCount, squads, origin };
  const rng = mulberry32(options.seed ?? 0xa11ce);

  if (!candidates.length || !tankerPool.length) {
    throw new Error('No viable fireline or tanker nodes for this scenario');
  }

  let population = Array.from({ length: POPULATION_SIZE }, () => randomGenome(context, rng));
  let bestEver = null;
  const convergence = [];
  const series = [];

  for (let generation = 0; generation < GENERATIONS; generation++) {
    const scored = population.map((genome) => {
      const result = evaluateGenome(genome, context);
      return { genome, ...result };
    });
    scored.sort((a, b) => a.loss - b.loss);

    if (!bestEver || scored[0].loss < bestEver.loss) bestEver = scored[0];
    convergence.push(Math.round(bestEver.loss * 100) / 100);
    series.push({
      generation: generation + 1,
      loss: Math.round(bestEver.loss * 100) / 100,
      ecologicalValueBurned: Math.round(bestEver.objectives[0] * 100) / 100,
      crewSlopeRisk: Math.round(bestEver.objectives[2] * 100) / 100,
      hectaresSaved: bestEver.hectaresSaved ?? 0,
    });

    const next = scored.slice(0, 4).map((item) => item.genome);
    while (next.length < POPULATION_SIZE) {
      const parentA = tournament(scored, rng).genome;
      const parentB = tournament(scored, rng).genome;
      next.push(mutate(crossover(parentA, parentB, rng, context), context, rng));
    }
    population = next;
  }

  const finalScored = population.map((genome) => ({ genome, ...evaluateGenome(genome, context) }));
  finalScored.sort((a, b) => a.loss - b.loss);
  if (!bestEver || finalScored[0].loss < bestEver.loss) {
    bestEver = finalScored[0];
    series.push({
      generation: GENERATIONS,
      loss: Math.round(bestEver.loss * 100) / 100,
      ecologicalValueBurned: Math.round(bestEver.objectives[0] * 100) / 100,
      crewSlopeRisk: Math.round(bestEver.objectives[2] * 100) / 100,
      hectaresSaved: bestEver.hectaresSaved ?? 0,
    });
  }

  const fireline = bestEver.lineCells
    .slice(0, MAX_FIRELINE_CELLS)
    .map((item) => ({
      ...item,
      cell: item.cell,
      anchored: Boolean(item.anchored),
      manualCut: Boolean(item.manualCut),
    }))
    .sort((a, b) => a.x - b.x || a.y - b.y);

  const tankers = bestEver.tankerCells.slice(0, tankerCount).map((item, i) => ({
    id: `tanker-${i + 1}`,
    name: `${item.cell?.name || (item.cell?.fuel === 'safe_exit' ? 'Safe Exit Ramp' : 'Road Access Node')} · Tanker ${i + 1}`,
    x: item.x,
    y: item.y,
    cell: item.cell,
    access: item.cell?.fuel === 'safe_exit' ? 'safe_exit_road_node' : 'road_node',
    latLon: gridToLatLon(item.x, item.y, grid.length),
    nearestCrewMeters: 0,
  }));

  const squadAssignments = assignSquads({
    grid,
    heatmap: fireHeatmap,
    fireline,
    squads,
    origin,
    deploymentOrigin,
    tankers,
    hazardArrivalGrid,
    uncertaintyGrid,
    routeOptions,
  });
  tankers.forEach((tanker) => {
    tanker.nearestCrewMeters = squadAssignments.length
      ? Math.round(Math.min(...squadAssignments.map((s) => gridDistanceMeters(s.position, tanker, grid.length))))
      : 0;
  });

  const covered = new Set();
  squadAssignments.forEach((squad) => squad.containmentCells.forEach((p) => covered.add(`${p.x},${p.y}`)));
  const containmentPercent = fireline.length
    ? Math.min(100, Math.round((covered.size / fireline.length) * 100))
    : 0;

  const firelineTrapViolations = fireline.filter((p) => p.cell?.isTrap === true).length;
  const firelineSlopeViolations = fireline.filter((p) => (p.cell?.slopeDeg ?? 0) > MAX_SLOPE).length;
  const firelineCutBarrierViolations = fireline.filter(
    (p) => p.cell?.fuel === 'water' || p.cell?.fuel === 'safe_exit',
  ).length;
  let minSectorSeparation = Infinity;
  for (let i = 0; i < squadAssignments.length; i++) {
    for (let j = i + 1; j < squadAssignments.length; j++) {
      const d = chebyshev(squadAssignments[i].position, squadAssignments[j].position);
      if (d < minSectorSeparation) minSectorSeparation = d;
    }
  }
  if (!Number.isFinite(minSectorSeparation)) minSectorSeparation = 0;
  const uniqueSectors = new Set(squadAssignments.map((squad) => squad.sector)).size;
  const maxFirelineSlope = fireline.reduce(
    (max, p) => Math.max(max, Number(p.cell?.slopeDeg) || 0),
    0,
  );

  const lcesCompliant =
    fireline.length > 0 &&
    firelineTrapViolations === 0 &&
    firelineSlopeViolations === 0 &&
    firelineCutBarrierViolations === 0 &&
    squadAssignments.every((s) => !s.lcesBreach) &&
    squadAssignments.every((s) => Array.isArray(s.escapeRoute) && s.escapeRoute.length > 0);

  const constraints = {
    firelineTrapExclusions: firelineTrapViolations === 0,
    firelineSlopeLimit: {
      limitDeg: MAX_SLOPE,
      maxSlopeDeg: Math.round(maxFirelineSlope * 10) / 10,
      violations: firelineSlopeViolations,
      pass: firelineSlopeViolations === 0,
    },
    firelineNoWaterOrExitCut: firelineCutBarrierViolations === 0,
    naturalBarrierAnchoring: {
      anchoredCells: fireline.filter((p) => p.anchored).length,
      totalCells: fireline.length,
      ratio: fireline.length
        ? Math.round((fireline.filter((p) => p.anchored).length / fireline.length) * 100) / 100
        : 0,
    },
    tankerRoadNodesOnly: tankers.every(
      (tanker) =>
        tanker.cell &&
        (tanker.cell.fuel === 'safe_exit' ||
          (tanker.y === grid.length - 3 && tanker.cell.fuel !== 'water')),
    ),
    squadUniqueSectors: uniqueSectors === squadAssignments.length,
    squadCollisionFree: squadAssignments.length < 2 || minSectorSeparation >= 2,
    squadMinSeparationCells: minSectorSeparation,
    escapeRoutesVerified: squadAssignments.every(
      (squad) => Array.isArray(squad.escapeRoute) && squad.escapeRoute.length > 0,
    ),
    escapeTargets: squadAssignments.map((squad) => squad.escapeTargetType),
    lcesCompliant,
  };

  const objectives = bestEver.objectives.map((value) => Math.round(value * 100) / 100);

  return {
    fireOrigin: { ...origin },
    deploymentOrigin: { ...deploymentOrigin },
    fireline,
    firelineTargets: fireline.map((p) => ({ x: p.x, y: p.y })),
    squads: squadAssignments,
    assignments: squadAssignments,
    tankers,
    containmentPercent,
    lcesCompliant,
    constraints,
    manualCutCells: fireline.filter((p) => p.manualCut).length,
    barrierAnchoredCells: fireline.filter((p) => p.anchored).length,
    generatedAt: options.generatedAt || new Date().toISOString(),
    runId: options.runId ?? 0,
    ai: {
      algorithm: 'weighted_sum_genetic_heuristic',
      algorithmLabel: 'Weighted-sum genetic heuristic (local scenario; not NSGA-II)',
      objectiveMethod: 'weighted_sum_scalarization',
      nsgaIiCompliant: false,
      dataProvenance: 'SIMULATION',
      generations: GENERATIONS,
      populationSize: POPULATION_SIZE,
      nonDominatedFinalCount: paretoFrontSize(finalScored),
      paretoFrontSize: paretoFrontSize(finalScored),
      bestLoss: Math.round(bestEver.loss * 100) / 100,
      convergence,
      series,
      objectives: {
        ecologicalValueBurned: objectives[0],
        firelineCutEffort: objectives[1],
        crewSlopeRisk: objectives[2],
        waterSupplyDistance: objectives[3],
      },
      hectaresSaved: bestEver.hectaresSaved ?? 0,
      modelConfidence: null,
      modelStatus: 'DEMO_MODEL',
      validatedOnNilgiris: false,
      inferenceMs: fireHeatmap?.inferenceMs ?? 0,
      thermalFeedbackHeatmap: Boolean(fireHeatmap?.calibration),
      calibratedHeatmap: false,
      thermalCalibration: fireHeatmap?.calibration || null,
      hazardAwareRouting: Boolean(hazardArrivalGrid),
      uncertaintyAware: Boolean(uncertaintyGrid),
    },
  };
}

export default runAiOptimizer;
