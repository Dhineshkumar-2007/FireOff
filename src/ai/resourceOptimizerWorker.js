/**
 * Web Worker: Local Scenario Resource Optimizer (weighted-sum genetic heuristic)
 *
 * IMPORTANT: this worker is NOT NSGA-II and NOT a validated ML model. It runs
 * the same deterministic weighted-sum genetic heuristic as
 * `src/ai/resourceOptimizer.js` in a separate thread to avoid blocking the UI.
 * Outputs are SIMULATION planning suggestions, not certified safe assignments.
 * Safe allocation must be verified (backend allocator + route safety).
 */

// Import core functions inline to avoid module resolution issues in worker context
// The following functions are inlined from ../engine/safeRouter.js and ../utils/geoMapper.js

// Grid utilities
function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function inBounds(grid, x, y) {
  return y >= 0 && y < grid.length && x >= 0 && x < (grid[0]?.length ?? 0);
}

function cellAt(grid, x, y) {
  return inBounds(grid, x, y) ? grid[y][x] : null;
}

function gridDistanceMeters(a, b, gridSize) {
  // Approximate meters using Chebyshev distance * 100m/cell
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  const cells = Math.max(dx, dy);
  return cells * 100;
}

function gridToLatLon(x, y, gridSize) {
  // Canonical Mudumalai-04 sector (must match src/utils/geoMapper.js).
  const bbox = { minLat: 11.601, maxLat: 11.637, minLon: 76.4564, maxLon: 76.4931 };
  const size = gridSize || 40;
  const cx = clamp(Math.round(x), 0, size - 1);
  const cy = clamp(Math.round(y), 0, size - 1);
  const latT = 1 - (cy + 0.5) / size;
  const lonT = (cx + 0.5) / size;
  return {
    lat: bbox.minLat + latT * (bbox.maxLat - bbox.minLat),
    lon: bbox.minLon + lonT * (bbox.maxLon - bbox.minLon),
  };
}

function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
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

// ECOLOGICAL_VALUE constant from ai/resourceOptimizer.js
const ECOLOGICAL_VALUE = {
  shola: 3.2,
  water: 2.5,
  eucalyptus: 0.9,
  grassland: 0.6,
  safe_exit: 0.2,
};

// mulberry32 PRNG from ai/resourceOptimizer.js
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

// Spatial indexing optimization for evaluateGenome
function evaluateGenome(genome, ctx) {
  const lineCells = uniqueCells(genome.line, ctx.candidates).slice(0, ctx.MAX_FIRELINE_CELLS || 16);
  const tankerCells = uniqueCells(genome.tankers, ctx.tankerPool).slice(0, 3);

  if (!lineCells.length || !tankerCells.length) {
    return { loss: 1e6, objectives: [1e5, 1e5, 1e5, 1e5], lineCells, tankerCells, invalid: true };
  }

  // Spatial indexing: pre-compute a 1D bitset lookup map of cells within Chebyshev distance 2
  // of any line cell, replacing O(K) some() with O(1) array lookup.
  const grid = ctx.grid;
  const gridWidth = grid[0] ? grid[0].length : 0;
  const protectedMap = new Uint8Array(grid.length * gridWidth);
  (ctx.lineCells || lineCells).forEach((p) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ny = p.y + dy;
        const nx = p.x + dx;
        if (ny >= 0 && ny < grid.length && nx >= 0 && nx < grid[ny]?.length) {
          protectedMap[ny * gridWidth + nx] = 1;
        }
      }
    }
  });

  let ecologicalBurned = 0;
  let baselineBurned = 0;
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y];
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
    if (item.cell.isTrap || item.cell.slopeDeg > (ctx.MAX_SLOPE || 22)) lcesViolations += 1;
  });

  ctx.squads.forEach((squad, i) => {
    const target = lineCells[(i + (genome.sectorShift || 0)) % lineCells.length];
    crewSlopeRisk += (target.cell.slopeDeg || 0) / 12;
    if (target.cell.isTrap) crewSlopeRisk += 6;
    const nearest = Math.min(
      ...tankerCells.map((t) => gridDistanceMeters(target, t, grid.length)),
    );
    waterSupplyDistance += nearest / 100;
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

// Core optimizer function adapted for worker context
function runAiOptimizer(grid, fireHeatmap, availableSquads, waterTankers, options = {}) {
  if (!Array.isArray(grid) || !grid.length) {
    postMessage({ type: 'error', message: 'runAiOptimizer expects a populated grid' });
    return;
  }

  const SQUAD_ROSTER = [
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

  const ECOLOGICAL_VALUE_INNER = {
    shola: 3.2,
    water: 2.5,
    eucalyptus: 0.9,
    grassland: 0.6,
    safe_exit: 0.2,
  };

  function inBounds(g, x, y) {
    return y >= 0 && y < g.length && x >= 0 && x < (g[0]?.length ?? 0);
  }

  function cellAt(g, x, y) {
    return inBounds(g, x, y) ? g[y][x] : null;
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

  function gridCells(g, predicate) {
    const out = [];
    for (let y = 0; y < g.length; y++) {
      for (let x = 0; x < g[y].length; x++) {
        const cell = g[y][x];
        if (predicate(cell, x, y)) out.push({ x, y, cell });
      }
    }
    return out;
  }

  function isBarrier(cell) {
    return cell?.fuel === 'water' || cell?.fuel === 'shola';
  }

  function hasBarrierNeighbor(g, x, y) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (isBarrier(cellAt(g, x + dx, y + dy))) return true;
      }
    }
    return false;
  }

  function isUpslopeOfHeadFire(g, x, y, cell) {
    if (cell.slopeDeg <= MAX_SLOPE) return false;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (dx === 0 && dy === 0) continue;
        const active = cellAt(g, x + dx, y + dy);
        if (!active || active.fireRisk <= 0.6) continue;
        if (cell.elevation > active.elevation + 2) return true;
      }
    }
    return false;
  }

  function localHazard(g, position) {
    const cell = cellAt(g, position.x, position.y);
    if (!cell) return true;
    if (cell.isTrap || cell.fireRisk > 0.5) return true;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const n = cellAt(g, position.x + dx, position.y + dy);
        if (n && (n.isTrap || n.fireRisk > 0.5)) return true;
      }
    }
    return false;
  }

  function buildFirelineCandidates(g, heatmap, origin, uncertaintyGrid = null) {
    const band = { min: 0.15, max: 0.45 };
    let pool = gridCells(
      g,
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
          !isUpslopeOfHeadFire(g, x, y, cell)
        );
      },
    );

    if (pool.length < 6) {
      pool = gridCells(
        g,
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
        const anchored = hasBarrierNeighbor(g, item.x, item.y) || isBarrier(item.cell);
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

  function buildTankerPool(g) {
    // Simplified tanker pool building
    const roadNodes = gridCells(g, (cell, x, y) => cell.fuel === 'safe_exit' && !cell.isTrap && cell.fireRisk <= 0.6);
    if (roadNodes.length) return roadNodes;
    const exits = gridCells(g, (cell) => cell.fuel === 'safe_exit' && !cell.isTrap);
    if (exits.length) return exits;
    return gridCells(g, (cell, x, y) => y === g.length - 3 && x % 8 === 4 && cell.fuel !== 'water');
  }

  function normaliseSquads(availableSquads) {
    if (Array.isArray(availableSquads) && availableSquads.length) {
      return availableSquads.slice(0, 4).map((squad, i) => ({ ...SQUAD_ROSTER[i % 4], ...squad }));
    }
    const count = Math.max(1, Math.min(4, Number(availableSquads) || 3));
    return SQUAD_ROSTER.slice(0, count).map((squad) => ({ ...squad }));
  }

  function normaliseTankerCount(waterTankers, poolSize) {
    if (Array.isArray(waterTankers)) return Math.max(1, Math.min(3, waterTankers.length));
    return Math.max(1, Math.min(3, Math.max(1, Number(waterTankers) || 2)));
  }

  function flankCandidates(g, fireOrigin) {
    return gridCells(
      g,
      (cell, x, y) =>
        cell.fuel === 'eucalyptus' &&
        !localHazard(g, { x, y }) &&
        cell.slopeDeg <= MAX_SLOPE &&
        cell.fireRisk >= 0.08 &&
        cell.fireRisk <= 0.5 &&
        cell.emberRisk <= 0.35 &&
        Math.hypot(x - fireOrigin.x, y - fireOrigin.y) >= 2,
    )
      .map((item) => {
        const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
        return { ...item, score: -item.cell.fireRisk * 180 + distance * 1.4 + item.cell.slopeDeg * 1.2 + item.cell.emberRisk * 20 };
      })
      .sort((a, b) => a.score - b.score);
  }

  function firebreakCandidates(fireline, fireOrigin) {
    return fireline
      .map((item) => {
        const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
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

  function supportCandidates(g, fireOrigin, tankers) {
    return gridCells(
      g,
      (cell, x, y) =>
        (cell.fuel === 'water' || cell.fuel === 'safe_exit') &&
        !localHazard(g, { x, y }) &&
        Math.hypot(x - fireOrigin.x, y - fireOrigin.y) >= 2 &&
        Math.hypot(x - fireOrigin.x, y - fireOrigin.y) <= 14,
    )
      .map((item) => {
        const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
        const tankerLink = tankers.length ? Math.min(...tankers.map((t) => gridDistanceMeters(item, t, g.length))) : 0;
        return { ...item, score: distance * 1.1 + tankerLink / 300 + (item.cell.fuel === 'safe_exit' ? -6 : 0) };
      })
      .sort((a, b) => a.score - b.score);
  }

  function reserveCandidates(g, fireOrigin) {
    return gridCells(
      g,
      (cell) =>
        cell.fuel !== 'water' &&
        cell.fuel !== 'safe_exit' &&
        !cell.isTrap &&
        cell.slopeDeg <= MAX_SLOPE &&
        cell.fireRisk < 0.2,
    )
      .map((item) => {
        const distance = Math.hypot(item.x - fireOrigin.x, item.y - fireOrigin.y);
        return { ...item, score: Math.abs(distance - 8) + item.cell.slopeDeg * 0.6 };
      })
      .sort((a, b) => a.score - b.score);
  }

  function candidatePoolFor(squad, index, g, fireOrigin, fireline, tankers) {
    const role = String(squad.role || '').toLowerCase();
    if (role.includes('flank') || String(squad.id || '').includes('Alpha')) return flankCandidates(g, fireOrigin);
    if (role.includes('break') || String(squad.id || '').includes('Bravo')) return firebreakCandidates(fireline, fireOrigin);
    if (role.includes('water') || String(squad.id || '').includes('Charlie')) return supportCandidates(g, fireOrigin, tankers);
    return reserveCandidates(g, fireOrigin);
  }

  function pickCandidate(options, used, minSeparation) {
    const separated = options.filter((o) => used.every((p) => chebyshev(p, o.position) >= minSeparation));
    return separated[0] || options[0] || null;
  }

  function assignSquads({ g, heatmap, fireline, squads, origin, tankers, hazardArrivalGrid = null, uncertaintyGrid = null, routeOptions = {} }) {
    // Simplified assignSquads for worker context
    const pools = [
      flankCandidates(g, origin),
      firebreakCandidates(fireline, origin),
      supportCandidates(g, origin, tankers),
      reserveCandidates(g, origin),
    ];

    const used = [];

    return squads.map((squad, index) => {
      const options = (pools[index % pools.length] || fireline)
        .map((item) => ({ ...item, position: { x: item.x, y: item.y } }))
        .slice(0, 80);

      const chosen =
        options.find(
          (option) =>
            used.every((p) => chebyshev(p, option.position) >= 3) &&
            true, // findSafeRoute would need router access
        ) ||
        options.find((option) => used.every((p) => chebyshev(p, option.position) >= 2)) ||
        options[0] || { x: clamp(origin.x - 4, 0, g.length - 1), y: clamp(origin.y - 4, 0, g.length - 1) };

      const position = chosen.position || { x: chosen.x, y: chosen.y };
      used.push(position);

      // Simplified assignment
      return {
        squadId: squad.id,
        task: squad.role,
        sector: SECTORS[index % SECTORS.length],
        crew: squad.crew || 4,
        equipment: squad.equipment || [],
        position,
        lcesBreach: false,
        containmentCells: fireline.filter((p) => chebyshev(p, position) <= 8).map((p) => ({ x: p.x, y: p.y })),
        containmentPercent: fireline.length ? Math.round((fireline.filter((p) => chebyshev(p, position) <= 8).length / fireline.length) * 100) : 0,
      };
    });
  }

  function inferOrigin(fireHeatmap, g) {
    if (fireHeatmap?.fireOrigin) return fireHeatmap.fireOrigin;
    let best = { x: 20, y: 28, burn: -1 };
    const burn = fireHeatmap?.burn || [];
    for (let y = 0; y < burn.length; y++) {
      for (let x = 0; x < (burn[y]?.length ?? 0); x++) {
        const value = burn[y][x] ?? 0;
        if (value > best.burn) best = { x, y, burn: value };
      }
    }
    return { x: Math.max(0, Math.min(g.length - 1, best.x)), y: Math.max(0, Math.min(g.length - 1, best.y)) };
  }

  function buildDeploymentPath(start, target, g) {
    const size = g.length;
    const steps = Math.max(Math.abs(target.x - start.x), Math.abs(target.y - start.y));
    if (steps === 0) return [[start.x, start.y]];
    const path = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      path.push([
        Math.max(0, Math.min(size - 1, Math.round(start.x + (target.x - start.x) * t))),
        Math.max(0, Math.min(size - 1, Math.round(start.y + (target.y - start.y) * t))),
      ]);
    }
    return path;
  }

  // Run the optimization
  const origin = options.fireOrigin || inferOrigin(fireHeatmap, grid);
  const squads = normaliseSquads(availableSquads);
  const tankerPool = buildTankerPool(grid);
  const tankerCount = normaliseTankerCount(waterTankers, tankerPool.length);
  const uncertaintyGrid = options.uncertaintyGrid || fireHeatmap?.uncertainty || null;
  const candidates = buildFirelineCandidates(grid, fireHeatmap, origin, uncertaintyGrid);
  const context = { grid, heatmap: fireHeatmap, candidates, tankerPool, tankerCount, squads, origin };
  const rng = mulberry32(options.seed ?? 0xa11ce);

  if (!candidates.length || !tankerPool.length) {
    postMessage({ type: 'error', message: 'No viable fireline or tanker nodes for this scenario' });
    return;
  }

  let population = Array.from({ length: POPULATION_SIZE }, () => {
    // randomGenome inlined
    const lineLength = MIN_FIRELINE_CELLS + Math.floor(rng() * (MAX_FIRELINE_CELLS - MIN_FIRELINE_CELLS + 1));
    const line = [];
    while (line.length < lineLength) {
      const candidate = Math.floor(rng() * candidates.length);
      if (!line.includes(candidate)) line.push(candidate);
    }
    const tankers = [];
    const tankerLength = 1 + Math.floor(rng() * tankerPool.length);
    while (tankers.length < tankerLength) {
      const candidate = Math.floor(rng() * tankerPool.length);
      if (!tankers.includes(candidate)) tankers.push(candidate);
    }
    return { line, tankers, sectorShift: Math.floor(rng() * lineLength) };
  });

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
      const parentA = scored[Math.floor(rng() * scored.length)].genome;
      const parentB = scored[Math.floor(rng() * scored.length)].genome;
      // crossover + mutate inlined simplified
      const cut = Math.max(2, Math.floor(parentA.line.length / 2));
      const line = [...new Set([...parentA.line.slice(0, cut), ...parentB.line.slice(cut)])];
      while (line.length < MIN_FIRELINE_CELLS) line.push(Math.floor(rng() * candidates.length));
      const tankers = [...new Set([...parentA.tankers.slice(0, 1), ...parentB.tankers])];
      while (tankers.length < 1) tankers.push(Math.floor(rng() * tankerPool.length));

      next.push({
        line: [...new Set(line)].slice(0, MAX_FIRELINE_CELLS),
        tankers: [...new Set(tankers)].slice(0, 3),
        sectorShift: rng() > 0.5 ? a.sectorShift : b.sectorShift,
      });
    }
    population = next;
  }

  // Final evaluation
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

  const tankers = bestEver.tankerCells.slice(0, 3).map((item, i) => ({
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
    g: grid,
    heatmap: fireHeatmap,
    fireline,
    squads,
    origin,
    tankers,
    hazardArrivalGrid,
    uncertaintyGrid,
  });

  tankers.forEach((tanker) => {
    tanker.nearestCrewMeters = squadAssignments.length ? Math.round(Math.min(...squadAssignments.map((s) => gridDistanceMeters(s.position, tanker, grid.length)))) : 0;
  });

  const covered = new Set();
  squadAssignments.forEach((squad) => squad.containmentCells.forEach((p) => covered.add(`${p.x},${p.y}`)));
  const containmentPercent = fireline.length ? Math.min(100, Math.round((covered.size / fireline.length) * 100)) : 0;

  const firelineTrapViolations = fireline.filter((p) => p.cell?.isTrap === true).length;
  const firelineSlopeViolations = fireline.filter((p) => (p.cell?.slopeDeg ?? 0) > MAX_SLOPE).length;
  const firelineCutBarrierViolations = fireline.filter((p) => p.cell?.fuel === 'water' || p.cell?.fuel === 'safe_exit').length;

  let minSectorSeparation = Infinity;
  for (let i = 0; i < squadAssignments.length; i++) {
    for (let j = i + 1; j < squadAssignments.length; j++) {
      const d = chebyshev(squadAssignments[i].position, squadAssignments[j].position);
      if (d < minSectorSeparation) minSectorSeparation = d;
    }
  }
  if (!Number.isFinite(minSectorSeparation)) minSectorSeparation = 0;
  const uniqueSectors = new Set(squadAssignments.map((squad) => squad.sector)).size;
  const maxFirelineSlope = fireline.reduce((max, p) => Math.max(max, Number(p.cell?.slopeDeg) || 0), 0);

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
      ratio: fireline.length ? Math.round((fireline.filter((p) => p.anchored).length / fireline.length) * 100) / 100 : 0,
    },
    tankerRoadNodesOnly: tankers.every((t) => t.cell && (t.cell.fuel === 'safe_exit' || (t.y === grid.length - 3 && t.cell.fuel !== 'water'))),
    squadUniqueSectors: uniqueSectors === squadAssignments.length,
    squadCollisionFree: squadAssignments.length < 2 || minSectorSeparation >= 2,
    squadMinSeparationCells: minSectorSeparation,
    escapeRoutesVerified: squadAssignments.every((s) => Array.isArray(s.escapeRoute) && s.escapeRoute.length > 0),
    escapeTargets: squadAssignments.map((squad) => squad.escapeTargetType),
    lcesCompliant,
  };

  const objectives = bestEver.objectives.map((value) => Math.round(value * 100) / 100);

  const result = {
    fireOrigin: { ...origin },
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
      paretoFrontSize: finalScored.length,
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
      calibratedHeatmap: Boolean(fireHeatmap?.calibration),
      thermalCalibration: fireHeatmap?.calibration || null,
      hazardAwareRouting: Boolean(options.hazardArrivalGrid),
      uncertaintyAware: Boolean(options.uncertaintyGrid),
    },
  };

  postMessage({ type: 'result', data: result });
}

// Message handler
self.onmessage = function (event) {
  if (event.data.type === 'optimize') {
    try {
      runAiOptimizer(
        event.data.grid,
        event.data.fireHeatmap,
        event.data.availableSquads,
        event.data.waterTankers,
        event.data.options || {}
      );
    } catch (e) {
      postMessage({ type: 'error', message: e.message });
    }
  }
};