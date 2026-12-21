import { createNilgiriGrid } from '../src/data/nilgiriGrid.js';
import { runClosedLoopTick } from '../src/core/closedLoopEngine.js';
import {
  buildOfflineStatePacket,
  cacheOfflineState,
  restoreOfflineState,
  OFFLINE_STATE_SCHEMA,
} from '../src/core/offlineSync.js';
import { findSafeRoute } from '../src/engine/safeRouter.js';
import { simulateFire } from '../src/engine/firePhysics.js';

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

const base = createNilgiriGrid();
const origin = { x: 20, y: 28 };

// 1) Full closed-loop tick in dense fog + comms blackout simulation.
const tick = runClosedLoopTick({
  baseGrid: base,
  fireOrigin: origin,
  windDeg: 0,
  windSpeed: 25,
  minutes: 45,
  horizonMinutes: 60,
  fogMode: true,
  squadCount: 3,
  tankerCount: 2,
  runId: 7,
  seed: 0xa11ce + 7,
  minutesAhead: 15,
  droneSteps: 12,
  persistOffline: false,
});

// Step A: uncertainty map exists and grows in fog cells.
assert(tick.stepA.cells === 1600, 'Step A should run over all 40x40 cells');
assert(tick.rawCurrentSim.heatmap.uncertainty?.length === 40, 'uncertainty grid missing');
assert(tick.stepA.uncertainty.mean > 0.05, 'fog uncertainty should be non-zero');
assert(tick.stepA.fogCells > 50, 'fog/smoke cells should be detected in fog mode');
assert(tick.stepA.inferenceMs >= 0, 'inference latency should be non-negative');

// Step B: 3 MARL drones scan, collapse uncertainty and feed the model back.
assert(tick.agents.drones.length === 3, 'expected 3 recon drones');
assert(tick.stepB.observations > 0, 'drones should emit thermal observations');
assert(tick.stepB.scannedCells > 0, 'drones should scan cells');
assert(tick.agents.uncertainty.after < tick.agents.uncertainty.before, 'uncertainty must drop after recon');
assert(tick.agents.uncertainty.reductionPercent > 0, 'uncertainty reduction percent should be > 0');
assert(tick.agents.modelFeedback.current.uncertaintyReductionPercent > 0, 'thermal feedback should collapse uncertainty');
assert(tick.agents.modelFeedback.predicted.uncertaintyReductionPercent > 0, 'predicted heatmap should be recalibrated');
// Every scanned observation center must have 0 uncertainty after feedback.
const scannedSet = new Set(tick.agents.observations.map((obs) => `${obs.x},${obs.y}`));
let collapsed = 0;
for (const key of scannedSet) {
  const [x, y] = key.split(',').map(Number);
  assert(tick.agents.modelFeedback.current.appliedObservations > 0, 'feedback obs missing');
  if ((tick.currentSim.heatmap.uncertainty?.[y]?.[x] ?? 1) === 0) collapsed += 1;
}
assert(collapsed === scannedSet.size, 'scanned cells must collapse uncertainty to 0');

// Step C: NSGA-II consumes calibrated predictions under LCES constraints.
const plan = tick.plan;
assert(plan.ai.generations === 40, 'optimizer should run 40 generations');
assert(plan.ai.convergence.length === 40, 'convergence series length mismatch');
assert(plan.ai.series?.length >= 40, 'objective series missing');
assert(plan.ai.calibratedHeatmap === true, 'optimizer must consume calibrated predictions');
assert(plan.fireline.length > 0, 'containment fireline should have cells');
assert(plan.squads.length === 3, 'expected 3 squads');
assert(plan.tankers.length >= 1 && plan.tankers.length <= 3, 'expected 1-3 road-node tankers');
for (const point of plan.fireline) {
  assert(point.cell?.isTrap !== true, 'fireline must forbid canyon traps');
  assert((point.cell?.slopeDeg ?? 99) <= 22, 'fireline must forbid slope > 22 deg');
  assert(point.cell?.fuel !== 'water' && point.cell?.fuel !== 'safe_exit', 'fireline cut cannot be on water/exit itself');
}
for (const tanker of plan.tankers) {
  const onRoad = tanker.cell?.fuel === 'safe_exit' || (tanker.y === 37 && tanker.cell?.fuel !== 'water');
  assert(onRoad, 'tankers must sit on road / safe-exit nodes');
}
const sectors = new Set(plan.squads.map((squad) => squad.sector));
assert(sectors.size === plan.squads.length, 'squad sectors must be collision-free and unique');
for (const squad of plan.squads) {
  assert(squad.escapeRoute?.length > 0, `squad ${squad.squadId} missing A* escape route`);
  assert(Array.isArray(squad.containmentCells), 'squad missing containment coords');
  assert(typeof squad.tankerDistanceMeters === 'number', 'squad missing tanker distance');
}
assert(plan.constraints?.firelineTrapExclusions === true, 'LCES trap check failed');
assert(plan.constraints?.firelineSlopeLimit?.pass === true, 'LCES slope check failed');
assert(plan.constraints?.squadCollisionFree === true, 'sector collision check failed');
assert(plan.constraints?.escapeRoutesVerified === true, 'escape route verification failed');
assert(typeof plan.lcesCompliant === 'boolean', 'LCES compliance flag missing');

// Step D: compact offline state packet.
const offline = tick.offlineState;
assert(offline.schema === OFFLINE_STATE_SCHEMA, 'offline schema mismatch');
assert(offline.squads.length === plan.squads.length, 'packet must contain one mission per squad');
for (const mission of offline.squads) {
  assert(Array.isArray(mission.containment), 'packet missing containment coordinates');
  assert(mission.containment.every((p) => Array.isArray(p) && p.length === 2), 'bad containment coord format');
  assert(typeof mission.tankerDistanceMeters === 'number', 'packet missing tanker distance');
  assert(Array.isArray(mission.escape) && mission.escape.length > 0, 'packet missing escape waypoints');
  assert(typeof mission.lcesAlert === 'boolean', 'packet missing LCES alert state');
}
assert(tick.stepD.packetBytes > 0 && tick.stepD.packetBytes < 12000, 'packet should be compact JSON');
const builtAgain = buildOfflineStatePacket({ plan, agents: tick.agents });
assert(builtAgain.squads.length === plan.squads.length, 'buildOfflineStatePacket mismatch');
// In Node, provide a minimal localStorage mirror so restore can be verified
// (browsers use Cache Storage + localStorage).
if (typeof globalThis.localStorage?.getItem !== 'function') {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  });
}
const cacheResult = await cacheOfflineState(offline);
assert(cacheResult.localStorage === true, 'localStorage mirror should be written');
assert(typeof cacheResult.bytes === 'number' && cacheResult.bytes > 0, 'cache sync result missing bytes');
const restored = await restoreOfflineState();
assert(restored.packet?.schema === OFFLINE_STATE_SCHEMA, 'restored offline packet missing');
assert(restored.source === 'local-storage', 'expected local-storage fallback in Node');

// 2) Edge case: all road exits blocked -> A* falls back to water stream refuge.
const blocked = createNilgiriGrid();
const currentGrid = simulateFire(blocked, origin, 0, 25, 45);
const blockedGrid = currentGrid.map((row) =>
  row.map((cell) => (cell.fuel === 'safe_exit' ? { ...cell, fireRisk: 1, isTrap: false } : { ...cell })),
);
const fallbackStart = { x: 10, y: 36 };
const startCell = blockedGrid[fallbackStart.y][fallbackStart.x];
assert(startCell.fuel !== 'water' && startCell.fireRisk <= 0.6, 'fallback test start must be passable land');
const fallback = findSafeRoute(blockedGrid, fallbackStart);
assert(fallback.targetType === 'water', `expected water fallback, got ${fallback.targetType}`);
assert(fallback.path.length > 1, 'water fallback path missing');
assert(fallback.path.every(([x, y]) => blockedGrid[y][x].fireRisk <= 0.6), 'route crosses burning cell');

// 3) Edge case: every exit and water cell blocked -> safe stay-put fallback.
const fullyBlocked = blockedGrid.map((row, y) =>
  row.map((cell, x) =>
    cell.fuel === 'water' || cell.fuel === 'safe_exit' ? { ...cell, fireRisk: 1 } : { ...cell },
  ),
);
const none = findSafeRoute(fullyBlocked, fallbackStart);
assert(none.targetType === 'none', 'expected none fallback when exits and water blocked');
assert(none.path.length === 1, 'stay-put fallback should be single cell');

console.log(
  JSON.stringify(
    {
      stepA: `${tick.stepA.inferenceMs}ms, uncertainty=${tick.stepA.uncertainty.mean}, fogCells=${tick.stepA.fogCells}`,
      stepB: `drones=${tick.agents.drones.length}, obs=${tick.stepB.observations}, uncertainty ${tick.stepB.uncertaintyBefore}→${tick.stepB.uncertaintyAfter} (-${tick.stepB.uncertaintyReductionPercent}%)`,
      stepC: `fireline=${plan.fireline.length} (${plan.barrierAnchoredCells} anchored), containment=${plan.containmentPercent}%, LCES=${plan.lcesCompliant}, squads=${plan.squads.map((s) => `${s.squadId}:${s.sector}:${s.escapeStatus}`).join(' | ')}`,
      stepD: `packet=${offline.squads.length} squads, ${tick.stepD.packetBytes} bytes, alerts=${offline.alerts.length}`,
      fallback: `${fallback.targetType} (${fallback.path.length} cells)`,
      durationMs: tick.durationMs,
    },
    null,
    2,
  ),
);
console.log('ALL CLOSED-LOOP CHECKS PASSED');
