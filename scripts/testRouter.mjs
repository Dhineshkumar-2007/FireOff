import { createNilgiriGrid } from '../src/data/nilgiriGrid.js';
import { simulateFire } from '../src/engine/firePhysics.js';
import { findSafeRoute, assessRouteSafety } from '../src/engine/safeRouter.js';
import { parseFsiSms } from '../src/utils/smsParser.js';
import { triggerRangerAlert, _alertsInternals } from '../src/utils/alerts.js';

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

function printRouteAscii(grid, path, origin, ranger) {
  const size = grid.length;
  const pathSet = new Set(path.map(([x, y]) => `${x},${y}`));
  const header = '    ' + Array.from({ length: size }, (_, x) => String(x % 10)).join('');
  console.log(header);
  for (let y = 0; y < size; y++) {
    let line = String(y).padStart(2, ' ') + ' |';
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      const key = `${x},${y}`;
      let ch = ' ';
      if (origin && origin.x === x && origin.y === y) ch = 'O';
      else if (ranger && ranger.x === x && ranger.y === y) ch = 'R';
      else if (pathSet.has(key)) ch = '*';
      else if (cell.fuel === 'water') ch = '~';
      else if (cell.fuel === 'safe_exit') ch = 'E';
      else if (cell.isTrap) ch = 'X';
      else if (cell.fireRisk >= 0.8) ch = '#';
      else if (cell.fireRisk >= 0.6) ch = '@';
      else if (cell.fireRisk >= 0.35) ch = 'o';
      else if (cell.fireRisk >= 0.12) ch = '.';
      else if (cell.emberRisk >= 0.2) ch = ':';
      line += ch;
    }
    line += '|';
    console.log(line);
  }
  console.log(header);
  console.log('Legend: O=origin R=ranger *=route X=trap #/@=fire o/.=risk :=ember ~=water E=safe_exit');
}

function summarizePath(path) {
  if (!path || path.length === 0) return '(empty)';
  const head = path.slice(0, 6).map(([x, y]) => `(${x},${y})`).join(' -> ');
  const tail = path.slice(-3).map(([x, y]) => `(${x},${y})`).join(' -> ');
  if (path.length <= 9) return path.map(([x, y]) => `(${x},${y})`).join(' -> ');
  return `${head} -> ... -> ${tail}`;
}

// --- SMS parser checks ---
const sampleSms = 'FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai North';
const parsed = parseFsiSms(sampleSms);
console.log('=== SMS Parser ===');
console.log('Input:', sampleSms);
console.log('Parsed:', parsed);
assert(parsed.isValid === true, 'sample SMS should be valid');
assert(Number.isInteger(parsed.x) && parsed.x >= 0 && parsed.x <= 39, 'parsed.x in range');
assert(Number.isInteger(parsed.y) && parsed.y >= 0 && parsed.y <= 39, 'parsed.y in range');
assert(parsed.x === 20 && parsed.y === 28, `sample SMS maps to (20,28), got (${parsed.x},${parsed.y})`);
assert(parsed.rawLat === 11.6114, 'rawLat parsed');
assert(parsed.rawLon === 76.4752, 'rawLon parsed');

const oob = parseFsiSms('FSI Fire Alert: Lat 11.5000, Lon 76.9000, Outside');
console.log('Out-of-bounds parsed:', oob);
assert(oob.isValid === false, 'out-of-bounds should be invalid');
assert(oob.x === null && oob.y === null, 'out-of-bounds must not return a fallback cell');

const malformed = parseFsiSms('FSI Fire Alert: no coords here');
assert(malformed.isValid === false && malformed.x === null && malformed.y === null, 'malformed SMS must be rejected without fallback cell');
console.log('SMS parser checks: OK\n');

// --- Routing scenario ---
const baseGrid = createNilgiriGrid();
const fireOrigin = { x: 20, y: 28 };
const simGrid = simulateFire(baseGrid, fireOrigin, 0, 25, 45);
const rangerPos = { x: 20, y: 15 }; // inside canyon / upslope of fire

const route = findSafeRoute(simGrid, rangerPos);

console.log('=== Safe Router ===');
console.log(`Fire origin: (${fireOrigin.x},${fireOrigin.y}) t=45min wind=0deg speed=25km/h`);
console.log(`Ranger start: (${rangerPos.x},${rangerPos.y})`);
console.log(`targetType: ${route.targetType}`);
console.log(`alertLevel: ${route.alertLevel}`);
console.log(`nextBearing: ${route.nextBearing} deg`);
console.log(`distanceMeters: ${route.distanceMeters}`);
console.log(`pathLength: ${route.path.length}`);
console.log(`path: ${summarizePath(route.path)}`);

assert(Array.isArray(route.path) && route.path.length > 0, 'route.path should be non-empty');
assert(route.path[0][0] === rangerPos.x && route.path[0][1] === rangerPos.y, 'path should start at ranger position');
assert(['SAFE', 'WARNING', 'TRAP'].includes(route.alertLevel), 'alertLevel valid');
assert(['safe_exit', 'water', 'none'].includes(route.targetType), 'targetType valid');
assert(Number.isFinite(route.nextBearing) && route.nextBearing >= 0 && route.nextBearing < 360, 'bearing in range');
assert(Number.isFinite(route.distanceMeters) && route.distanceMeters >= 100, 'distanceMeters sensible');

const last = route.path[route.path.length - 1];
const lastCell = simGrid[last[1]][last[0]];
console.log(`destination: (${last[0]},${last[1]}) fuel=${lastCell.fuel} fireRisk=${lastCell.fireRisk.toFixed(3)} emberRisk=${lastCell.emberRisk.toFixed(3)} isTrap=${lastCell.isTrap}`);
assert(
  (route.targetType === 'safe_exit' && lastCell.fuel === 'safe_exit') ||
  (route.targetType === 'water' && lastCell.fuel === 'water') ||
  route.targetType === 'none',
  'destination should match targetType'
);

// Ensure route does not step through active fire cells.
for (const [x, y] of route.path) {
  const c = simGrid[y][x];
  assert(c.fireRisk <= 0.6, `route steps through active fire at (${x},${y}) risk=${c.fireRisk}`);
}

// Ensure route avoids trap cells when possible (it should not choose a trap cell here).
const trapSteps = route.path.filter(([x, y]) => simGrid[y][x].isTrap);
console.log(`trapCellsOnPath: ${trapSteps.length}`);
assert(trapSteps.length === 0, 'route should avoid trap cells in this scenario');

// Show local neighborhood around ranger for context.
console.log('\nRanger neighborhood (5x5):');
for (let y = Math.max(0, rangerPos.y - 2); y <= Math.min(39, rangerPos.y + 2); y++) {
  const row = [];
  for (let x = Math.max(0, rangerPos.x - 2); x <= Math.min(39, rangerPos.x + 2); x++) {
    const c = simGrid[y][x];
    row.push({
      x,
      y,
      fuel: c.fuel,
      slope: c.slopeDeg,
      fire: +c.fireRisk.toFixed(2),
      ember: +c.emberRisk.toFixed(2),
      trap: c.isTrap,
    });
  }
  console.log(row.map((c) => `${c.x},${c.y}:${c.fuel[0]} f=${c.fire} e=${c.ember}${c.trap ? ' T' : ''}`).join(' | '));
}

console.log('\n=== Route Map (cropped view rows 0-39) ===');
printRouteAscii(simGrid, route.path, fireOrigin, rangerPos);

// --- Alerts module smoke check (no browser APIs in Node) ---
const alert = triggerRangerAlert(route.alertLevel, route.nextBearing, route.distanceMeters);
console.log('\n=== Alert (Node environment smoke) ===');
console.log(alert);
assert(typeof alert.message === 'string' && alert.message.length > 10, 'alert message should be built');
assert(alert.alertLevel === route.alertLevel, 'alert level should echo input');
assert(alert.vibrated === false, 'vibrate should be unavailable in Node');
assert(alert.spoken === false, 'speech should be unavailable in Node');
assert(_alertsInternals.normalizeBearing(-30) === 330, 'bearing normalization');
assert(_alertsInternals.buildMessage('TRAP', 135, 200).includes('Danger'), 'trap message content');

// === Time-aware safety checks ===
// Put a modeled fire arrival on every cell of the chosen route so the check
// is independent of which path A* selects.
const hazardGrid = Array.from({ length: 40 }, () => Array(40).fill(null));
for (const [x, y] of route.path) hazardGrid[y][x] = 100;

const routeWithHazard = findSafeRoute(simGrid, rangerPos, {
  hazardArrivalGrid: hazardGrid,
  safetyMarginMin: 10,
});
console.log('\n=== Time-Aware Safety Assessment ===');
console.log(`safetyStatus: ${routeWithHazard.safetyStatus}`);
console.log(`estimatedEvacuationTimeMinutes: ${routeWithHazard.estimatedEvacuationTimeMinutes}`);
console.log(`estimatedFireArrivalMinutes: ${routeWithHazard.estimatedFireArrivalMinutes}`);
console.log(`safetyMarginMinutes: ${routeWithHazard.safetyMarginMinutes}`);

// Route is walked at ~60 m/min on flat terrain (slower on slopes). With fire
// arrival at 100 min on every route cell, margin exceeds the 10 min requirement.
assert(routeWithHazard.safetyStatus === 'SAFE', 'route should be SAFE with sufficient margin');
assert(routeWithHazard.estimatedEvacuationTimeMinutes !== null, 'evacuation time should be computed');
assert(routeWithHazard.safetyMarginMinutes !== null, 'safety margin should be computed');
assert(
  routeWithHazard.estimatedEvacuationTimeMinutes >= routeWithHazard.distanceMeters / 100,
  'evacuation time should follow slow foot pace, not 400 m/min',
);

// Route safety assessment standalone
const assessment = assessRouteSafety(routeWithHazard, {
  hazardArrivalGrid: hazardGrid,
});
console.log(`standalone assessment: safetyStatus=${assessment.safetyStatus}`);
assert(assessment.safetyStatus === 'SAFE', 'standalone assessment should also be SAFE');

// UNKNOWN safety when no hazard data
const routeNoHazard = findSafeRoute(simGrid, rangerPos);
assert(routeNoHazard.safetyStatus === 'UNKNOWN', 'no hazard data should yield UNKNOWN safety');
assert(routeNoHazard.estimatedFireArrivalMinutes === null, 'no fire arrival without hazard grid');

// UNSAFE when fire arrives before evacuation
const hazardGridUnsafe = Array.from({ length: 40 }, () => Array(40).fill(null));
for (const [x, y] of route.path) hazardGridUnsafe[y][x] = 2;
const routeUnsafe = findSafeRoute(simGrid, rangerPos, {
  hazardArrivalGrid: hazardGridUnsafe,
  safetyMarginMin: 10,
});
assert(routeUnsafe.safetyStatus === 'UNSAFE', 'route should be UNSAFE when fire arrives too soon');

console.log('\nALL ROUTER CHECKS PASSED');
