/**
 * Legacy local operational planner (SIMULATION fallback).
 *
 * This module duplicates part of `src/ai/resourceOptimizer.js` for older
 * callers (squad packet refresh / D-pad overrides). It is a heuristic local
 * scenario planner, not a validated optimizer and not NSGA-II. The canonical
 * safety-constrained allocator for decision support is the backend
 * `backend/app/optimization/allocator.py` (with nearest-team baseline).
 *
 * Rules implemented:
 * - Min-cost / low-slope containment line ahead of the predicted 60-minute front
 *   (fireRisk 0.15 - 0.45), anchored to water streams and damp shola edges.
 * - LCES exclusions: no firebreak inside ravine traps or directly upslope of an
 *   active head fire on steep ground (slopeDeg > 22).
 * - Role-based squad targeting with distinct tactical sectors and collision avoidance.
 * - Independent A* escape route for every squad (safeRouter.js).
 * - Water tankers restricted to accessible road / safe-exit nodes.
 */

import { findSafeRoute, findWalkablePath } from './safeRouter.js';
import { gridDistanceMeters, gridToLatLon } from '../utils/geoMapper.js';

export const SQUAD_ROSTER = [
  {
    id: 'Squad Alpha',
    role: 'Flank Attack',
    crew: 6,
    equipment: ['backpack sprayers', 'heat shields'],
  },
  {
    id: 'Squad Bravo',
    role: 'Firebreak Construction',
    crew: 5,
    equipment: ['brush cutters', 'rake hoes'],
  },
  {
    id: 'Squad Charlie',
    role: 'Water & Perimeter Support',
    crew: 4,
    equipment: ['water carriers', 'portable pump'],
  },
  {
    id: 'Squad Delta',
    role: 'Reserve / Relief',
    crew: 4,
    equipment: ['first aid', 'radio relay'],
  },
];

export const DEFAULT_RESOURCES = {
  squadCount: 0,
  tankerCount: 0,
  squads: SQUAD_ROSTER,
  waterTankers: 0,
};

const FIRELINE_BAND = { min: 0.15, max: 0.45 };
const LCES_MAX_SLOPE = 22;
const MAX_FIRELINE_CELLS = 16;
const SECTOR_NAMES = ['NW-FLANK', 'S-RIDGE', 'E-WATER', 'N-RESERVE'];
const FALLBACK_TANKER_NODES = [
  { x: 4, y: 37, name: 'Road Ramp West' },
  { x: 20, y: 37, name: 'Road Ramp Centre' },
  { x: 35, y: 37, name: 'Road Ramp East' },
];

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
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

/**
 * Directly upslope of an active head fire means:
 * within two cells horizontally/vertically ahead of an actively burning cell,
 * at higher elevation, on steep ground. Those cells are never eligible.
 */
function isUpslopeOfHeadFire(grid, x, y, cell) {
  // Only steep ground (slopeDeg > 22) can trigger the direct-upslope exclusion.
  if (cell.slopeDeg <= LCES_MAX_SLOPE) return false;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (dx === 0 && dy === 0) continue;
      const active = cellAt(grid, x + dx, y + dy);
      if (!active || active.fireRisk <= 0.6) continue;
      // "Directly upslope" is elevation-based, so any steep higher cell beside an
      // active head is excluded regardless of compass direction.
      if (cell.elevation > active.elevation + 2) return true;
    }
  }
  return false;
}

function firelineScore(cell, x, y, fireOrigin) {
  const distance = Math.hypot(x - fireOrigin.x, y - fireOrigin.y);
  let score = cell.slopeDeg * 1.4;
  score += Math.abs(cell.fireRisk - 0.3) * 120;
  score += cell.emberRisk * 35;
  score += distance * 0.4;
  if (isBarrier(cell)) score -= 30;
  return score;
}

/**
 * Min-cost low-slope contour ahead of the predicted fire perimeter.
 * Natural barriers are preferred anchors; every returned cell passes LCES rules.
 */
function buildFireline(predictedGrid, currentGrid, fireOrigin) {
  const candidates = gridCells(
    predictedGrid,
    (cell, x, y) =>
      cell.fireRisk >= FIRELINE_BAND.min &&
      cell.fireRisk <= FIRELINE_BAND.max &&
      !cell.isTrap &&
      cell.slopeDeg <= LCES_MAX_SLOPE &&
      cell.fuel !== 'water' &&
      cell.fuel !== 'safe_exit' &&
      !isUpslopeOfHeadFire(predictedGrid, x, y, cell),
  )
    .map((item) => ({
      ...item,
      anchored: hasBarrierNeighbor(predictedGrid, item.x, item.y) || isBarrier(item.cell),
      manualCut: !isBarrier(item.cell),
      score: firelineScore(item.cell, item.x, item.y, fireOrigin),
    }))
    .sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);

  const anchored = candidates.filter((c) => c.anchored);
  const line = [];
  const pool = anchored.length > 0 ? anchored : candidates;

  for (const cand of pool) {
    if (line.length >= MAX_FIRELINE_CELLS) break;
    // Keep the contour connected/near-contiguous rather than duplicating cells.
    if (line.some((p) => chebyshev(p, cand) < 1)) continue;
    const liveCell = cellAt(currentGrid, cand.x, cand.y);
    if (
      !liveCell ||
      liveCell.isTrap ||
      liveCell.slopeDeg > LCES_MAX_SLOPE ||
      liveCell.fireRisk > 0.6
    ) continue;
    line.push(cand);
  }

  // Keep a geographically readable line west-to-east for map rendering.
  return line.sort((a, b) => a.x - b.x || a.y - b.y);
}

function buildDeploymentPath(start, target, grid) {
  return findWalkablePath(grid, start, target);
}

function nearestSupply(grid, position, tankers) {
  let water = null;
  let waterDistance = Infinity;
  for (const item of gridCells(grid, (cell) => cell.fuel === 'water' || cell.fuel === 'safe_exit')) {
    const d = gridDistanceMeters(position, item, grid.length);
    if (d < waterDistance) {
      waterDistance = d;
      water = item;
    }
  }

  let tanker = null;
  let tankerDistance = Infinity;
  for (const t of tankers) {
    const d = gridDistanceMeters(position, t, grid.length);
    if (d < tankerDistance) {
      tankerDistance = d;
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

function lcesBreachAt(grid, position, route) {
  return route.alertLevel === 'TRAP' || localHazard(grid, position);
}

function buildTankers(grid, squadPositions, count) {
  const roadNodes = gridCells(grid, (cell) => cell.fuel === 'safe_exit');
  const pool = roadNodes.length > 0
    ? roadNodes
    : FALLBACK_TANKER_NODES.map((n) => ({ ...n, cell: cellAt(grid, n.x, n.y) })).filter((n) => n.cell);

  const scored = pool.map((node, i) => {
    const nearestCrew = squadPositions.length
      ? Math.min(...squadPositions.map((p) => gridDistanceMeters(p, node, grid.length)))
      : 0;
    return {
      ...node,
      name: node.name || `Tanker ${i + 1} · Road Exit`,
      nearestCrewMeters: Math.round(nearestCrew),
      score: nearestCrew,
    };
  });

  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, count)
    .map((node, i) => ({
      id: `tanker-${i + 1}`,
      name: node.name,
      x: node.x,
      y: node.y,
      cell: node.cell,
      latLon: gridToLatLon(node.x, node.y, grid.length),
      nearestCrewMeters: node.nearestCrewMeters,
    }));
}

function pickCandidate(options, used, minSeparation) {
  const separated = options.filter((o) => used.every((p) => chebyshev(p, o.position) >= minSeparation));
  return separated[0] || options[0] || null;
}

function flankCandidates(grid, fireOrigin) {
  return gridCells(
    grid,
    (cell, x, y) =>
      cell.fuel === 'eucalyptus' &&
      !localHazard(grid, { x, y }) &&
      cell.slopeDeg <= LCES_MAX_SLOPE &&
      cell.fireRisk >= 0.08 &&
      cell.fireRisk <= 0.5 &&
      cell.emberRisk <= 0.35 &&
      Math.hypot(x - fireOrigin.x, y - fireOrigin.y) >= 2,
  )
    .map((item) => {
      const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
      // High-intensity eucalyptus flank: favour the hottest reachable cells.
      return { ...item, score: -item.cell.fireRisk * 180 + distance * 1.4 + item.cell.slopeDeg * 1.2 + item.cell.emberRisk * 20 };
    })
    .sort((a, b) => a.score - b.score);
}

function firebreakCandidates(fireline, fireOrigin) {
  return fireline
    .map((item) => {
      const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
      // Bravo takes the safest low-slope ridge: gentle ground, higher elevation,
      // low ember exposure, and a natural barrier anchor when available.
      return {
        ...item,
        score:
          item.cell.slopeDeg * 3 +
          item.cell.emberRisk * 25 -
          item.cell.elevation * 0.12 +
          Math.abs(distance - 9) * 0.5 +
          (item.anchored ? -12 : 0),
      };
    })
    .sort((a, b) => a.score - b.score);
}

function supportCandidates(grid, fireOrigin, tankers) {
  return gridCells(
    grid,
    (cell, x, y) =>
      (cell.fuel === 'water' || cell.fuel === 'safe_exit') &&
      !localHazard(grid, { x, y }) &&
      Math.hypot(x - fireOrigin.x, y - fireOrigin.y) >= 2 &&
      Math.hypot(x - fireOrigin.x, y - fireOrigin.y) <= 14,
  )
    .map((item) => {
      const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
      const tankerLink = tankers.length
        ? Math.min(...tankers.map((t) => gridDistanceMeters(item, t, grid.length)))
        : 0;
      // Charlie links a nearby water stream / road node to the closest tanker.
      return {
        ...item,
        score: distance * 1.1 + tankerLink / 300 + (item.cell.fuel === 'safe_exit' ? -6 : 0),
      };
    })
    .sort((a, b) => a.score - b.score);
}

function reserveCandidates(grid, fireOrigin) {
  return gridCells(
    grid,
    (cell) =>
      cell.fuel !== 'water' &&
      cell.fuel !== 'safe_exit' &&
      !cell.isTrap &&
      cell.slopeDeg <= LCES_MAX_SLOPE &&
      cell.fireRisk < 0.2,
  )
    .map((item) => {
      const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
      return { ...item, score: Math.abs(distance - 8) + item.cell.slopeDeg * 0.6 };
    })
    .sort((a, b) => a.score - b.score);
}

function candidatePoolFor(squad, index, grid, fireOrigin, fireline, tankers) {
  const role = String(squad.role || '').toLowerCase();
  const id = String(squad.id || '');
  if (role.includes('flank') || id.includes('Alpha')) return flankCandidates(grid, fireOrigin);
  if (role.includes('break') || id.includes('Bravo')) return firebreakCandidates(fireline, fireOrigin);
  if (role.includes('water') || id.includes('Charlie')) return supportCandidates(grid, fireOrigin, tankers);
  return reserveCandidates(grid, fireOrigin);
}

function normaliseSquads(resources) {
  const supplied = Array.isArray(resources?.squads) ? resources.squads : null;
  const parsedCount = Number(resources?.squadCount ?? supplied?.length ?? 0);
  const count = Number.isFinite(parsedCount) ? Math.max(0, Math.floor(parsedCount)) : 0;
  return Array.from({ length: count }, (_, i) => ({
    ...SQUAD_ROSTER[i % SQUAD_ROSTER.length],
    ...(supplied?.[i] || {}),
    id: supplied?.[i]?.id || SQUAD_ROSTER[i]?.id || `Field Unit ${i + 1}`,
    index: i,
  }));
}

function normaliseTankerCount(resources) {
  return Math.max(
    0,
    Math.floor(Number(resources?.waterTankers ?? resources?.tankerCount ?? 0) || 0),
  );
}

function assignmentFromCandidate(
  squad,
  candidate,
  grid,
  fireOrigin,
  tankers,
  index,
  deploymentOrigin = fireOrigin,
) {
  const position = { x: candidate.x, y: candidate.y };
  const route = findSafeRoute(grid, position);
  const supply = nearestSupply(grid, position, tankers);
  const targetCell = cellAt(grid, position.x, position.y);

  return {
    squadId: squad.id,
    task: squad.role,
    sector: SECTOR_NAMES[index % SECTOR_NAMES.length],
    crew: squad.crew ?? 4,
    equipment: squad.equipment ?? [],
    position,
    positionLatLon: gridToLatLon(position.x, position.y, grid.length),
    targetCell,
    deploymentPath: buildDeploymentPath(deploymentOrigin, position, grid),
    escapeRoute: route.path,
    safeEscapeRoute: route.path,
    escapeTargetType: route.targetType,
    nextBearing: route.nextBearing,
    escapeDistanceMeters: route.distanceMeters,
    escapeAlertLevel: route.alertLevel,
    escapeStatus: escapeStatusFor(route.alertLevel),
    waterDistanceMeters: supply.waterDistanceMeters,
    tankerDistanceMeters: supply.tankerDistanceMeters,
    assignedTanker: supply.tanker ? supply.tanker.name : null,
    nearestWaterCell: supply.water ? { x: supply.water.x, y: supply.water.y } : null,
    lcesBreach: lcesBreachAt(grid, position, route),
    containmentCells: [],
    containmentPercent: 0,
  };
}

function assignSquads(squads, grid, fireOrigin, fireline, tankers, deploymentOrigin = fireOrigin) {
  const used = [];
  const assignments = [];

  squads.forEach((squad, index) => {
    const options = candidatePoolFor(squad, index, grid, fireOrigin, fireline, tankers)
      .slice(0, 80)
      .map((c) => ({
        ...c,
        position: { x: c.x, y: c.y },
        deploymentPath: buildDeploymentPath(deploymentOrigin, { x: c.x, y: c.y }, grid),
      }))
      .filter((candidate) => candidate.deploymentPath.length > 0);
    let chosen = pickCandidate(options.slice(0, 16), used, 3);

    // Prefer a crew position whose own A* escape route is not already in TRAP.
    const safeOption = options
      .slice(0, 60)
      .find(
        (o) =>
          used.every((p) => chebyshev(p, o.position) >= 3) &&
          findSafeRoute(grid, o.position).alertLevel !== 'TRAP',
      );
    if (safeOption) chosen = safeOption;

    if (!chosen) {
      const fallback = { x: clamp(fireOrigin.x - 4, 0, grid.length - 1), y: clamp(fireOrigin.y - 4, 0, grid.length - 1) };
      chosen = { ...fallback, position: fallback, cell: cellAt(grid, fallback.x, fallback.y) };
    }

    const assignment = assignmentFromCandidate(
      squad,
      chosen,
      grid,
      fireOrigin,
      tankers,
      index,
      deploymentOrigin,
    );

    // Collision guard: nudge a coincident assignment into its own sector.
    if (used.some((p) => chebyshev(p, assignment.position) < 2)) {
      const nudged = {
        x: clamp(assignment.position.x + (index % 2 === 0 ? -3 : 3), 0, grid.length - 1),
        y: clamp(assignment.position.y + (index % 2 === 0 ? 3 : -3), 0, grid.length - 1),
      };
      const adjusted = assignmentFromCandidate(
        squad,
        { ...chosen, ...nudged, position: nudged },
        grid,
        fireOrigin,
        tankers,
        index,
        deploymentOrigin,
      );
      used.push(nudged);
      assignments.push(adjusted);
      return;
    }

    used.push(assignment.position);
    assignments.push(assignment);
  });

  // Attach low-slope fireline cells to the nearest crew for containment coverage.
  assignments.forEach((squad) => {
    squad.containmentCells = fireline
      .filter((p) => chebyshev(p, squad.position) <= 8)
      .map((p) => ({ x: p.x, y: p.y }));
    squad.containmentPercent = fireline.length
      ? Math.round((squad.containmentCells.length / fireline.length) * 100)
      : 0;
  });

  return assignments;
}

/**
 * Generate a deployment plan.
 *
 * @param {Array<Array<object>>} grid - current simulated grid (used for routes)
 * @param {{x:number,y:number}} fireOrigin
 * @param {{squadCount?:number, tankerCount?:number, predictedGrid?:Array, runId?:number}} resources
 */
export function optimizeDeployment(grid, fireOrigin, resources = {}) {
  if (!Array.isArray(grid) || grid.length === 0) {
    throw new Error('optimizeDeployment expects a populated grid');
  }

  const predictedGrid = Array.isArray(resources.predictedGrid) && resources.predictedGrid.length
    ? resources.predictedGrid
    : grid;
  const squads = normaliseSquads(resources);
  const deploymentOrigin = resources.deploymentOrigin || fireOrigin;
  const fireline = buildFireline(predictedGrid, grid, fireOrigin);
  const seedPositions = squads.map((squad, i) => ({
    x: clamp((fireOrigin.x + (i - 1) * 5), 0, grid.length - 1),
    y: clamp(fireOrigin.y - 4 - i, 0, grid.length - 1),
  }));
  const tankers = buildTankers(grid, seedPositions, normaliseTankerCount(resources));
  const assignments = assignSquads(squads, grid, fireOrigin, fireline, tankers, deploymentOrigin);

  const covered = new Set();
  assignments.forEach((squad) => {
    squad.containmentCells.forEach((p) => covered.add(`${p.x},${p.y}`));
  });
  const containmentPercent = fireline.length
    ? Math.min(100, Math.round((covered.size / fireline.length) * 100))
    : 0;
  const lcesCompliant =
    fireline.every((p) => !p.cell?.isTrap && p.cell?.slopeDeg <= LCES_MAX_SLOPE) &&
    assignments.every((s) => !s.lcesBreach);

  return {
    fireOrigin: { x: fireOrigin.x, y: fireOrigin.y },
    deploymentOrigin: { ...deploymentOrigin },
    fireline,
    firelineTargets: fireline.map((p) => ({ x: p.x, y: p.y })),
    squads: assignments,
    assignments,
    tankers,
    containmentPercent,
    lcesCompliant,
    manualCutCells: fireline.filter((p) => p.manualCut).length,
    barrierAnchoredCells: fireline.filter((p) => p.anchored).length,
    generatedAt: new Date().toISOString(),
    runId: resources.runId ?? 0,
  };
}

/**
 * Recompute one squad's route and supply distances after a field D-Pad move.
 */
export function refreshSquadAssignment(plan, squadId, position, grid, routeOptions = {}) {
  const squad = plan?.squads?.find((s) => s.squadId === squadId);
  if (!squad || !Array.isArray(grid)) return plan;

  const pos = {
    x: clamp(Math.round(position?.x ?? squad.position.x), 0, grid.length - 1),
    y: clamp(Math.round(position?.y ?? squad.position.y), 0, grid.length - 1),
  };
  const route = findSafeRoute(grid, pos, routeOptions);
  const supply = nearestSupply(grid, pos, plan.tankers || []);
  const updated = {
    ...squad,
    position: pos,
    positionLatLon: gridToLatLon(pos.x, pos.y, grid.length),
    targetCell: cellAt(grid, pos.x, pos.y),
    deploymentPath: buildDeploymentPath(plan.deploymentOrigin || plan.fireOrigin, pos, grid),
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
    lcesBreach: lcesBreachAt(grid, pos, route),
  };

  return {
    ...plan,
    squads: plan.squads.map((s) => (s.squadId === squadId ? updated : s)),
    assignments: plan.squads.map((s) => (s.squadId === squadId ? updated : s)),
    generatedAt: new Date().toISOString(),
  };
}

export function refreshTankerPositions(plan, positions, grid) {
  if (!plan || !Array.isArray(grid) || !positions || !Object.keys(positions).length) return plan;
  const tankers = (plan.tankers || []).map((tanker) => {
    const requested = positions[tanker.id];
    if (!requested) return tanker;
    const pos = {
      x: clamp(Math.round(requested.x ?? tanker.x), 0, grid[0].length - 1),
      y: clamp(Math.round(requested.y ?? tanker.y), 0, grid.length - 1),
    };
    const cell = cellAt(grid, pos.x, pos.y);
    const roadAccessible = cell?.fuel === 'safe_exit' || (pos.y === grid.length - 3 && cell?.fuel !== 'water');
    return {
      ...tanker,
      ...pos,
      cell,
      latLon: gridToLatLon(pos.x, pos.y, grid.length),
      access: roadAccessible ? (cell?.fuel === 'safe_exit' ? 'safe_exit_road_node' : 'road_node') : 'manual_position',
    };
  });
  const squads = (plan.squads || []).map((squad) => {
    const supply = nearestSupply(grid, squad.position, tankers);
    return {
      ...squad,
      waterDistanceMeters: supply.waterDistanceMeters,
      tankerDistanceMeters: supply.tankerDistanceMeters,
      assignedTanker: supply.tanker?.name || null,
    };
  });
  tankers.forEach((tanker) => {
    tanker.nearestCrewMeters = squads.length
      ? Math.round(Math.min(...squads.map((squad) => gridDistanceMeters(squad.position, tanker, grid.length))))
      : 0;
  });
  const tankerRoadNodesOnly = tankers.every(
    (tanker) => tanker.cell && (tanker.cell.fuel === 'safe_exit' || (tanker.y === grid.length - 3 && tanker.cell.fuel !== 'water')),
  );
  return {
    ...plan,
    tankers,
    squads,
    assignments: squads,
    constraints: plan.constraints
      ? { ...plan.constraints, tankerRoadNodesOnly }
      : plan.constraints,
    generatedAt: new Date().toISOString(),
  };
}

export function createSquadPacket(plan, squadId) {
  const squad = plan?.squads?.find((s) => s.squadId === squadId) || plan?.squads?.[0];
  if (!squad) return null;

  return {
    v: 1,
    app: 'Fire OFF',
    mode: 'FIELD_SQUAD_OFFLINE',
    squad: squad.squadId,
    sector: squad.sector,
    task: squad.task,
    crew: squad.crew,
    equipment: squad.equipment,
    origin: { x: plan.fireOrigin.x, y: plan.fireOrigin.y },
    pos: { x: squad.position.x, y: squad.position.y },
    latLon: squad.positionLatLon,
    fireline: plan.fireline.map((p) => [p.x, p.y]),
    escape: squad.escapeRoute,
    bearing: Math.round(squad.nextBearing),
    escapeM: squad.escapeDistanceMeters,
    escapeStatus: squad.escapeStatus,
    waterM: squad.waterDistanceMeters,
    tankerM: squad.tankerDistanceMeters,
    tanker: squad.assignedTanker,
    containmentPct: squad.containmentPercent,
    offline: true,
  };
}

export function encodePacket(packet) {
  try {
    return encodeURIComponent(JSON.stringify(packet));
  } catch {
    return '';
  }
}
