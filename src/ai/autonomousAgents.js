/**
 * [LOCAL SCENARIO POLICY] Simulated Drone Recon + Ground Safety Heuristics
 *
 * NOT reinforcement learning / NOT MARL. This is a deterministic rule-based
 * heuristic: three simulated drones choose grid moves by scoring a linear
 * hand-weighted value function over heuristic uncertainty reduction, ember
 * score, wind exposure, battery and travel cost. All drone readings are
 * SIMULATED (source: SIMULATED_THERMAL_RECON), not observed telemetry.
 *
 * Feedback assimilation into the local heatmap is scenario-only. Ground squads
 * receive a 15-minute simulated entrapment heuristic with independent A* route
 * checks. Fully local and deterministic — no learned policy, no RL training.
 */

import { findSafeRoute } from '../engine/safeRouter.js';
import { buildUncertaintyMap, summarizeUncertainty } from './fireSpreadModel.js';

const VALUE_WEIGHTS = {
  informationGain: 3.4,
  perimeterProximity: 0.9,
  revisitPenalty: 1.6,
  windRisk: 1.2,
  batteryRisk: 1.8,
  travelCost: 0.35,
};

const DRONE_ROSTER = [
  { id: 'drone-alpha', callsign: 'Kestrel-1', home: { x: 6, y: 34 }, color: '#f0abfc' },
  { id: 'drone-bravo', callsign: 'Kestrel-2', home: { x: 34, y: 32 }, color: '#c084fc' },
  { id: 'drone-charlie', callsign: 'Kestrel-3', home: { x: 20, y: 36 }, color: '#f9a8d4' },
];

const ACTIONS = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round(value, digits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function inBounds(grid, x, y) {
  return y >= 0 && y < grid.length && x >= 0 && x < (grid[0]?.length ?? 0);
}

function cellAt(grid, x, y) {
  return inBounds(grid, x, y) ? grid[y][x] : null;
}

function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

function windVector(windDeg) {
  const rad = degToRad(windDeg);
  return { x: Math.sin(rad), y: -Math.cos(rad) };
}

/** Fog / zero-visibility sectors used by the map overlay and legacy callers. */
export function buildFogSectors(fogMode = false, size = 40) {
  const scale = fogMode ? 1 : 0.18;
  return [
    { id: 'fog-chimney', x: Math.round(size * 0.5), y: Math.round(size * 0.36), radius: 7, strength: 0.72 * scale },
    { id: 'fog-west', x: Math.round(size * 0.28), y: Math.round(size * 0.22), radius: 5, strength: 0.55 * scale },
    { id: 'fog-east', x: Math.round(size * 0.76), y: Math.round(size * 0.64), radius: 6, strength: 0.5 * scale },
  ];
}

function cloneGrid(grid) {
  return Array.isArray(grid) ? grid.map((row) => row.map((value) => Number(value) || 0)) : [];
}

function perimeterScore(heatmap, x, y) {
  const burn = heatmap?.burn?.[y]?.[x] ?? 0;
  return clamp(1 - Math.abs(burn - 0.42) / 0.42, 0, 1);
}

/**
 * Heuristic value for one simulated drone action. Priors favour cells with high
 * heuristic uncertainty * ember score while penalising wind exposure, battery
 * drain and revisits. When battery is low the policy starts returning home.
 */
function qValue({ grid, heatmap, remaining, visited, wind, windSpeed, battery, home, from, action }) {
  const size = grid.length;
  const nx = clamp(from.x + action[0], 0, size - 1);
  const ny = clamp(from.y + action[1], 0, (grid[0]?.length ?? size) - 1);
  const cell = cellAt(grid, nx, ny);

  const uncertainty = remaining?.[ny]?.[nx] ?? 0;
  const ember = heatmap?.ember?.[ny]?.[nx] ?? cell?.emberRisk ?? 0;
  const burn = heatmap?.burn?.[ny]?.[nx] ?? cell?.fireRisk ?? 0;

  // Heuristic policy objective: reduce simulated uncertainty where ember score is high.
  const infoGain = uncertainty * (0.25 + 0.75 * clamp(ember, 0, 1));
  const entropyWeighted = uncertainty * (1 - Math.abs(burn - 0.45));
  const perimeter = perimeterScore(heatmap, nx, ny);
  const revisit = visited.has(`${nx},${ny}`) ? 1 : 0;

  const dx = action[0];
  const dy = action[1];
  const travel = Math.hypot(dx, dy);
  const windDot = travel > 0 ? (dx * wind.x + dy * wind.y) / travel : 0;
  const windRisk = clamp(0.5 - windDot * 0.5, 0, 1);
  const windPenalty = windRisk * (1 + clamp((windSpeed - 25) / 40, 0, 1));
  const batteryRisk = clamp(1 - battery / 100, 0, 1);
  const travelCost = travel / 1.414;
  const rtbPenalty = battery < 34 ? Math.hypot(nx - home.x, ny - home.y) * 0.6 : 0;

  // Drones never enter the active convective core, but may sample its edge.
  const corePenalty = cell && cell.fireRisk > 0.85 ? 1.5 : 0;

  return (
    VALUE_WEIGHTS.informationGain * (infoGain * 2.4 + entropyWeighted * 0.55) +
    VALUE_WEIGHTS.perimeterProximity * perimeter -
    VALUE_WEIGHTS.revisitPenalty * revisit -
    VALUE_WEIGHTS.windRisk * windPenalty -
    VALUE_WEIGHTS.batteryRisk * batteryRisk -
    VALUE_WEIGHTS.travelCost * travelCost -
    rtbPenalty -
    corePenalty
  );
}

function runDronePolicy({ grid, heatmap, baseUncertainty, windDeg, windSpeed, steps }) {
  const wind = windVector(windDeg);
  const size = grid.length;
  const remaining = cloneGrid(baseUncertainty);
  const allObservations = [];
  const scannedCells = new Set();

  const scanCell = (drone, position, step, battery) => {
    const { x, y } = position;
    const cell = cellAt(grid, x, y);
    const predictedBurn = clamp(Number(heatmap?.burn?.[y]?.[x] ?? 0), 0, 1);
    const predictedEmber = clamp(Number(heatmap?.ember?.[y]?.[x] ?? 0), 0, 1);
    // Ground-truth thermal reading for the local digital twin. Clearly labelled
    // SIMULATED when the digital twin is the source.
    const trueBurn = clamp(Number(cell?.fireRisk ?? predictedBurn), 0, 1);
    const trueEmber = clamp(Number(cell?.emberRisk ?? predictedEmber), 0, 1);
    const uncertaintyBefore = remaining[y]?.[x] ?? 0;
    const priority = uncertaintyBefore * (0.25 + 0.75 * clamp(predictedEmber, 0, 1));

    // Closed-loop scan: this cell is now resolved.
    if (remaining[y]) remaining[y][x] = 0;
    scannedCells.add(`${x},${y}`);

    const observation = {
      x,
      y,
      step,
      droneId: drone.id,
      callsign: drone.callsign,
      burn: round(trueBurn, 3),
      ember: round(trueEmber, 3),
      predictedBurn: round(predictedBurn, 3),
      predictedEmber: round(predictedEmber, 3),
      uncertaintyBefore: round(uncertaintyBefore, 3),
      priority: round(priority, 3),
      battery: Math.round(battery),
      source: 'SIMULATED_THERMAL_RECON',
    };
    allObservations.push(observation);
    return { observation, priority };
  };

  const drones = DRONE_ROSTER.map((drone, index) => {
    let position = { ...drone.home };
    let battery = 100;
    const visited = new Set([`${position.x},${position.y}`]);
    const path = [[position.x, position.y]];
    const telemetry = [];
    const scans = [];

    // Scan the launch cell immediately.
    const initial = scanCell(drone, position, 0, battery);
    scans.push(initial.observation);

    for (let step = 0; step < steps; step++) {
      let best = null;
      for (const action of ACTIONS) {
        const nx = clamp(position.x + action[0], 0, size - 1);
        const ny = clamp(position.y + action[1], 0, (grid[0]?.length ?? size) - 1);
        const value = qValue({
          grid,
          heatmap,
          remaining,
          visited,
          wind,
          windSpeed,
          battery,
          home: drone.home,
          from: position,
          action,
        });
        if (!best || value > best.value) best = { action, value, nx, ny };
      }

      position = { x: best.nx, y: best.ny };
      visited.add(`${position.x},${position.y}`);
      path.push([position.x, position.y]);

      const travel = Math.hypot(best.action[0], best.action[1]);
      const windLoad = clamp(0.6 + windSpeed / 60 + travel * 0.25, 0.35, 1.9);
      const scanCost = 0.25;
      battery = clamp(battery - (2.0 * windLoad + scanCost) - (index === 2 ? 0.35 : 0), 8, 100);

      const scan = scanCell(drone, position, step + 1, battery);
      scans.push(scan.observation);

      telemetry.push({
        step: step + 1,
        x: position.x,
        y: position.y,
        value: round(best.value, 2),
        informationGain: round(scan.priority, 2),
        battery: Math.round(battery),
      });
    }

    const avgGain = telemetry.length
      ? telemetry.reduce((sum, t) => sum + t.informationGain, 0) / telemetry.length
      : 0;

    return {
      id: drone.id,
      callsign: drone.callsign,
      color: drone.color,
      path,
      position,
      battery: Math.round(battery),
      samples: Math.max(0, path.length - 1),
      scans: scans.length,
      scannedCells: scans.map((obs) => [obs.x, obs.y]),
      observations: scans,
      status: battery < 25 ? 'RTB' : 'SCANNING',
      telemetry,
      infoGain: round(avgGain, 2),
      batteryStart: 100,
    };
  });

  return { drones, remaining, observations: allObservations, scannedCells };
}

function localThreat(grid, heatmap, position) {
  let maxBurn = 0;
  let maxEmber = 0;
  let trapNearby = 0;
  let steepUpslope = 0;

  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = position.x + dx;
      const y = position.y + dy;
      const cell = cellAt(grid, x, y);
      if (!cell) continue;

      const burn = heatmap?.burn?.[y]?.[x] ?? cell.fireRisk ?? 0;
      const ember = heatmap?.ember?.[y]?.[x] ?? cell.emberRisk ?? 0;
      if (burn > maxBurn) maxBurn = burn;
      if (ember > maxEmber) maxEmber = ember;
      if (cell.isTrap) trapNearby += 1;
      if (cell.slopeDeg > 22 && burn > 0.4 && cell.elevation > (cellAt(grid, position.x, position.y)?.elevation ?? 0)) {
        steepUpslope += 1;
      }
    }
  }

  return { maxBurn, maxEmber, trapNearby, steepUpslope };
}

/**
 * Ground Safety Agent: project heat 15 minutes ahead, detect chimney
 * entrapment, and attach an independent A* retreat route per squad.
 */
function runSquadSafetyAgents({ grid, heatmap, squads = [], minutesAhead = 15, hazardArrivalGrid = null }) {
  const horizon = clamp(minutesAhead / 15, 0.4, 2);

  return squads.map((squad, index) => {
    const position = squad.position || { x: 20, y: 15 };
    const threat = localThreat(grid, heatmap, position);
    const risk = clamp(
      (threat.maxBurn * 0.42 + threat.maxEmber * 0.33 + (threat.trapNearby > 0 ? 0.28 : 0) +
        (threat.steepUpslope > 0 ? 0.16 : 0)) * horizon,
      0,
      1,
    );

    const route = findSafeRoute(grid, position, {
      hazardArrivalGrid,
      safetyMarginMin: 10,
    });
    const routeVerifiedSafe =
      route.safetyStatus === 'SAFE' &&
      route.targetType === 'safe_exit' &&
      route.alertLevel === 'SAFE';
    const routeUnsafe =
      route.safetyStatus === 'UNSAFE' ||
      route.alertLevel === 'TRAP' ||
      route.targetType === 'none';
    const breach = risk >= 0.42 || !routeVerifiedSafe;
    const level =
      risk >= 0.62 || routeUnsafe || route.alertLevel === 'TRAP'
        ? 'TRAP'
        : risk >= 0.42 || !routeVerifiedSafe || route.safetyStatus !== 'SAFE'
          ? 'WARNING'
          : 'SAFE';
    const reasons = [];
    if (threat.maxBurn > 0.45) reasons.push('simulated fire front within 200m');
    if (threat.maxEmber > 0.35) reasons.push('downwind ember jump zone');
    if (threat.trapNearby > 0) reasons.push('chimney trap inside 2-cell buffer');
    if (threat.steepUpslope > 0) reasons.push('steep upslope head-fire corridor');
    if (!routeVerifiedSafe) reasons.push(`escape route not verified safe (${route.safetyStatus})`);
    if (!reasons.length) reasons.push('LCES buffer clear');

    return {
      squadId: squad.squadId || squad.id || `Squad-${index + 1}`,
      sector: squad.sector || 'UNASSIGNED',
      position,
      risk: round(risk, 2),
      level,
      breach,
      horizonMinutes: minutesAhead,
      bearing: route.nextBearing,
      escapeDistanceMeters: route.distanceMeters,
      escapeRoute: route.path,
      targetType: route.targetType,
      safetyStatus: route.safetyStatus,
      safetyMarginMinutes: route.safetyMarginMinutes,
      estimatedFireArrivalMinutes: route.estimatedFireArrivalMinutes,
      estimatedEvacuationTimeMinutes: route.estimatedEvacuationTimeMinutes,
      reason: reasons.join(' • '),
      advice:
        level === 'TRAP'
          ? `MOVE NOW to bearing ${Math.round(route.nextBearing)}° (${Math.round(route.distanceMeters)}m)`
          : level === 'WARNING'
            ? `Prepare retreat along bearing ${Math.round(route.nextBearing)}°`
            : 'Hold sector, monitor simulated fire front',
    };
  });
}

/**
 * Recompute the squad entrapment forecast for an explicit squad list. Used by
 * the closed-loop orchestrator after the optimizer assigns sectors.
 */
export function runSquadSafetyAssessment({
  grid,
  heatmap,
  squads = [],
  minutesAhead = 15,
  hazardArrivalGrid = null,
}) {
  if (!grid?.length) return { squadRisks: [], alerts: [] };
  const squadRisks = runSquadSafetyAgents({ grid, heatmap, squads, minutesAhead, hazardArrivalGrid });
  const alerts = squadRisks
    .filter((s) => s.breach)
    .map((s) => ({
      squadId: s.squadId,
      level: s.level,
      bearing: s.bearing,
      distanceMeters: s.escapeDistanceMeters,
      message: s.advice,
    }));
  return { squadRisks, alerts };
}

function resolveUncertainty({ heatmap, grid, fogMode, windDeg, windSpeed, fireOrigin, uncertaintyGrid }) {
  if (Array.isArray(uncertaintyGrid) && uncertaintyGrid.length === grid.length) {
    return cloneGrid(uncertaintyGrid);
  }
  if (Array.isArray(heatmap?.uncertainty) && heatmap.uncertainty.length === grid.length) {
    return cloneGrid(heatmap.uncertainty);
  }
  const derived = buildUncertaintyMap({
    burn: heatmap?.burn,
    ember: heatmap?.ember,
    size: grid.length,
    fogMode,
    windDeg,
    windSpeed,
    origin: fireOrigin || null,
  });
  return cloneGrid(derived.uncertainty);
}

/**
 * Main deterministic simulated recon / safety heuristic entry point.
 */
export function runAutonomousAgents({
  grid,
  fireHeatmap,
  squads = [],
  windDeg = 0,
  windSpeed = 15,
  fogMode = false,
  minutesAhead = 15,
  steps = 10,
  fireOrigin = null,
  uncertaintyGrid = null,
  hazardArrivalGrid = null,
}) {
  const size = grid?.length ?? 0;
  if (!size) {
    return {
      policy: 'deterministic_linear_value_heuristic',
      isReinforcementLearning: false,
      dataProvenance: 'SIMULATION',
      drones: [],
      squadRisks: [],
      fogSectors: [],
      alerts: [],
      observations: [],
      uncertainty: { before: 0, after: 0, reductionPercent: 0, scannedCells: 0, observations: 0 },
      summary: {},
    };
  }

  const sectors = buildFogSectors(fogMode, size);
  const baseUncertainty = resolveUncertainty({
    heatmap: fireHeatmap,
    grid,
    fogMode,
    windDeg,
    windSpeed,
    fireOrigin,
    uncertaintyGrid,
  });
  const beforeSummary = summarizeUncertainty(baseUncertainty);

  const recon = runDronePolicy({
    grid,
    heatmap: fireHeatmap,
    baseUncertainty,
    windDeg,
    windSpeed,
    steps,
  });

  const afterSummary = summarizeUncertainty(recon.remaining);
  const reductionPercent = beforeSummary.mean > 0
    ? Math.max(0, Math.round(((beforeSummary.mean - afterSummary.mean) / beforeSummary.mean) * 10000) / 100)
    : 0;

  const { squadRisks, alerts } = runSquadSafetyAssessment({
    grid,
    heatmap: fireHeatmap,
    squads,
    minutesAhead,
    hazardArrivalGrid,
  });

  const avgInfoGain = recon.drones.length
    ? recon.drones.reduce((sum, d) => sum + d.infoGain, 0) / recon.drones.length
    : 0;
  const avgBattery = recon.drones.length
    ? recon.drones.reduce((sum, d) => sum + d.battery, 0) / recon.drones.length
    : 0;

  return {
    policy: 'deterministic_linear_value_heuristic',
    isReinforcementLearning: false,
    dataProvenance: 'SIMULATION',
    drones: recon.drones,
    squadRisks,
    fogSectors: sectors,
    alerts,
    observations: recon.observations,
    uncertainty: {
      before: round(beforeSummary.mean, 4),
      after: round(afterSummary.mean, 4),
      reductionPercent,
      scannedCells: recon.scannedCells.size,
      observations: recon.observations.length,
      highBefore: beforeSummary.highCells,
      highAfter: afterSummary.highCells,
    },
    summary: {
      activeDrones: recon.drones.length,
      avgInfoGain: round(avgInfoGain, 2),
      avgBattery: Math.round(avgBattery),
      forecastMinutes: minutesAhead,
      fogMode,
      trappedSquads: squadRisks.filter((s) => s.level === 'TRAP').length,
      warnedSquads: squadRisks.filter((s) => s.level === 'WARNING').length,
      uncertaintyReductionPercent: reductionPercent,
      droneScans: recon.observations.length,
    },
  };
}

export default runAutonomousAgents;
