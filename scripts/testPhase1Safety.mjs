import * as geo from '../src/utils/geoMapper.js';
import * as sms from '../src/utils/smsParser.js';
import * as router from '../src/engine/safeRouter.js';
import * as agents from '../src/ai/autonomousAgents.js';
import * as offline from '../src/core/offlineSync.js';
import * as alerts from '../src/utils/alerts.js';

const results = [];
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function close(actual, expected, tolerance, message) {
  assert(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${message} (expected ~${expected}, got ${actual})`,
  );
}

function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (error) {
    failed += 1;
    results.push({ name, ok: false, error: error.message });
  }
}

function makeGrid(size = 10) {
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => ({
      x,
      y,
      elevation: 1000,
      slopeDeg: 0,
      fuel: 'grassland',
      fireRisk: 0,
      emberRisk: 0,
      isTrap: false,
    })),
  );
}

function hazardGrid(size, value = null) {
  return Array.from({ length: size }, () => Array(size).fill(value));
}

function lineHazard(size, y, fromX, toX, value = 100) {
  const grid = hazardGrid(size);
  for (let x = fromX; x <= toX; x += 1) grid[y][x] = value;
  return grid;
}

function zeroHeatmap(size) {
  return {
    burn: Array.from({ length: size }, () => Array(size).fill(0)),
    ember: Array.from({ length: size }, () => Array(size).fill(0)),
  };
}

// --- Shared slope-aware walking speed ---
test('shared walking speed is ~60 m/min flat and slows on slopes', () => {
  assert(typeof router.walkingSpeedMPerMin === 'function', 'walkingSpeedMPerMin export missing');
  close(router.walkingSpeedMPerMin(0), 60, 0.5, 'flat walking speed should be ~60 m/min');
  assert(
    router.walkingSpeedMPerMin(20) < router.walkingSpeedMPerMin(0) * 0.9,
    'slope should reduce walking speed',
  );
  assert(
    typeof router.FLAT_WALKING_SPEED_M_PER_MIN === 'number' &&
      router.FLAT_WALKING_SPEED_M_PER_MIN >= 55 &&
      router.FLAT_WALKING_SPEED_M_PER_MIN <= 65,
    'flat speed constant should be ~60 m/min',
  );
});

test('default route evacuation time uses ~60 m/min, not 400 m/min', () => {
  const grid = makeGrid(10);
  grid[0][6].fuel = 'safe_exit';
  const route = router.findSafeRoute(grid, { x: 0, y: 0 });
  assert(route.targetType === 'safe_exit', 'expected safe_exit route');
  close(route.distanceMeters, 600, 1, '600m straight route distance');
  close(route.estimatedEvacuationTimeMinutes, 10, 0.1, '600m at 60m/min = 10min');
});

test('route evacuation time increases on steep terrain', () => {
  const flat = makeGrid(10);
  flat[0][6].fuel = 'safe_exit';
  const steep = makeGrid(10);
  steep[0][6].fuel = 'safe_exit';
  for (const row of steep) for (const cell of row) cell.slopeDeg = 20;
  const flatRoute = router.findSafeRoute(flat, { x: 0, y: 0 });
  const steepRoute = router.findSafeRoute(steep, { x: 0, y: 0 });
  assert(
    steepRoute.estimatedEvacuationTimeMinutes > flatRoute.estimatedEvacuationTimeMinutes * 1.1,
    'steep route should take longer than flat route',
  );
});

test('squad safety assessment shares 60 m/min slope-aware timing', () => {
  const grid = makeGrid(10);
  grid[0][6].fuel = 'safe_exit';
  const assessment = agents.runSquadSafetyAssessment({
    grid,
    heatmap: zeroHeatmap(10),
    squads: [{ squadId: 'Squad Alpha', position: { x: 0, y: 0 } }],
    hazardArrivalGrid: lineHazard(10, 0, 0, 6, 100),
  });
  const risk = assessment.squadRisks[0];
  assert(risk, 'missing squad risk');
  close(risk.escapeDistanceMeters, 600, 1, 'squad distance');
  close(risk.estimatedEvacuationTimeMinutes, 10, 0.1, 'squad ETA should use 60m/min');
});

// --- Real path distance ---
test('path distance sums real step lengths: 100m cardinal, ~141m diagonal', () => {
  assert(typeof router.pathDistanceMeters === 'function', 'pathDistanceMeters export missing');

  const straight = makeGrid(6);
  straight[0][1].fuel = 'safe_exit';
  const straightRoute = router.findSafeRoute(straight, { x: 0, y: 0 });
  assert(straightRoute.path.length === 2, 'straight path should be two cells');
  close(straightRoute.distanceMeters, 100, 0.5, 'one cardinal step is 100m');

  const diagonal = makeGrid(6);
  diagonal[1][1].fuel = 'safe_exit';
  const diagonalRoute = router.findSafeRoute(diagonal, { x: 0, y: 0 });
  assert(diagonalRoute.path.length === 2, 'diagonal path should be two cells');
  close(diagonalRoute.distanceMeters, 141.421, 0.5, 'one diagonal step is 141.42m');

  close(
    router.pathDistanceMeters([[0, 0], [1, 0], [2, 0]]),
    200,
    0.5,
    'two cardinal steps are 200m',
  );
  close(
    router.pathDistanceMeters([[0, 0], [1, 1], [2, 2]]),
    282.843,
    1,
    'two diagonal steps are 282.84m',
  );
});

// --- Per-cell fire arrival check with 10 minute margin ---
test('intermediate route cell fire arrival below 10-minute margin is not SAFE', () => {
  const grid = makeGrid(8);
  grid[0][4].fuel = 'safe_exit';
  const hazard = lineHazard(8, 0, 0, 4, 100);
  // Reach (2,0) at t~3.33min. Fire arrives at 6min => margin ~2.67min (<10).
  hazard[0][2] = 6;
  const route = router.findSafeRoute(grid, { x: 0, y: 0 }, { hazardArrivalGrid: hazard });
  assert(route.safetyStatus === 'WARNING', `expected WARNING, got ${route.safetyStatus}`);
  assert(route.alertLevel !== 'SAFE', 'alertLevel must not be SAFE with thin margin');
  assert(route.safetyMarginMinutes < 10, 'safety margin should reflect intermediate cell');
  const standalone = router.assessRouteSafety(route, { hazardArrivalGrid: hazard });
  assert(standalone.safetyStatus === 'WARNING', `standalone expected WARNING, got ${standalone.safetyStatus}`);
});

test('intermediate route cell reached after fire arrival is UNSAFE', () => {
  const grid = makeGrid(8);
  grid[0][4].fuel = 'safe_exit';
  const hazard = lineHazard(8, 0, 0, 4, 100);
  // Reach (2,0) at t~3.33min. Fire arrives at 1min => already too late.
  hazard[0][2] = 1;
  const route = router.findSafeRoute(grid, { x: 0, y: 0 }, { hazardArrivalGrid: hazard });
  assert(route.safetyStatus === 'UNSAFE', `expected UNSAFE, got ${route.safetyStatus}`);
  assert(route.alertLevel !== 'SAFE', 'unsafe route must not alert SAFE');
  const standalone = router.assessRouteSafety(route, { hazardArrivalGrid: hazard });
  assert(standalone.safetyStatus === 'UNSAFE', `standalone expected UNSAFE, got ${standalone.safetyStatus}`);
});

test('verified route with >=10 min margin at every cell can be SAFE', () => {
  const grid = makeGrid(8);
  grid[0][4].fuel = 'safe_exit';
  const hazard = lineHazard(8, 0, 0, 4, 100);
  const route = router.findSafeRoute(grid, { x: 0, y: 0 }, { hazardArrivalGrid: hazard });
  assert(route.safetyStatus === 'SAFE', `expected SAFE, got ${route.safetyStatus}`);
  assert(route.alertLevel === 'SAFE', `expected SAFE alert, got ${route.alertLevel}`);
});

// --- No SAFE without a verified route ---
test('route without hazard arrival data is never SAFE', () => {
  const grid = makeGrid(8);
  grid[0][4].fuel = 'safe_exit';
  const route = router.findSafeRoute(grid, { x: 0, y: 0 });
  assert(route.safetyStatus === 'UNKNOWN', `expected UNKNOWN, got ${route.safetyStatus}`);
  assert(route.alertLevel !== 'SAFE', 'unverified route must not alert SAFE');
});

test('water fallback route is not a verified SAFE route', () => {
  const grid = makeGrid(8);
  grid[0][4].fuel = 'safe_exit';
  grid[0][4].fireRisk = 1;
  grid[0][4].isTrap = false;
  grid[3][0].fuel = 'water';
  const hazard = hazardGrid(8, 100);
  const route = router.findSafeRoute(grid, { x: 0, y: 0 }, { hazardArrivalGrid: hazard });
  assert(route.targetType === 'water', `expected water fallback, got ${route.targetType}`);
  assert(route.safetyStatus !== 'SAFE', 'water fallback cannot be SAFE');
  assert(route.alertLevel !== 'SAFE', 'water fallback alert must not be SAFE');
});

test('no-route fallback is never SAFE', () => {
  const grid = makeGrid(8);
  grid[0][4].fuel = 'safe_exit';
  grid[0][4].fireRisk = 1;
  grid[3][0].fuel = 'water';
  grid[3][0].fireRisk = 1;
  const hazard = hazardGrid(8, 100);
  const route = router.findSafeRoute(grid, { x: 0, y: 0 }, { hazardArrivalGrid: hazard });
  assert(route.targetType === 'none', `expected none, got ${route.targetType}`);
  assert(route.safetyStatus === 'UNKNOWN', `expected UNKNOWN, got ${route.safetyStatus}`);
  assert(route.alertLevel !== 'SAFE', 'no-route fallback must not alert SAFE');
});

test('AI safety level cannot override unverified route to SAFE', () => {
  const grid = makeGrid(10);
  grid[0][4].fuel = 'safe_exit';
  const noHazard = agents.runSquadSafetyAssessment({
    grid,
    heatmap: zeroHeatmap(10),
    squads: [{ squadId: 'Squad Alpha', position: { x: 0, y: 0 } }],
    hazardArrivalGrid: null,
  });
  const risk = noHazard.squadRisks[0];
  assert(risk.safetyStatus !== 'SAFE', `risk safetyStatus=${risk.safetyStatus}`);
  assert(risk.level !== 'SAFE', 'AI zero-risk heatmap must not mark an unverified route SAFE');

  const hazard = lineHazard(10, 0, 0, 4, 100);
  hazard[0][2] = 1;
  const unsafe = agents.runSquadSafetyAssessment({
    grid,
    heatmap: zeroHeatmap(10),
    squads: [{ squadId: 'Squad Alpha', position: { x: 0, y: 0 } }],
    hazardArrivalGrid: hazard,
  });
  assert(
    unsafe.squadRisks[0].level !== 'SAFE',
    'AI zero-risk heatmap must not override an UNSAFE route to SAFE',
  );
});

test('offline packet defaults unverified squad safety to UNKNOWN, not SAFE', () => {
  const mission = offline.buildSquadMission(
    {},
    {
      squadId: 'Squad Alpha',
      position: { x: 0, y: 0 },
      escapeRoute: [[0, 0], [1, 0]],
    },
    null,
    0,
  );
  assert(mission.safetyStatus !== 'SAFE', `expected non-SAFE, got ${mission.safetyStatus}`);
});

test('alert helper never turns UNKNOWN/missing level into SAFE', () => {
  const unknownMessage = alerts._alertsInternals.buildMessage('UNKNOWN', 90, 200);
  assert(!/route clear/i.test(unknownMessage), 'UNKNOWN must not claim route clear');
  const triggered = alerts.triggerRangerAlert('UNKNOWN', 90, 200);
  assert(triggered.alertLevel !== 'SAFE', 'UNKNOWN alert must not normalize to SAFE');
});

// --- SMS validation and unified coordinate mapping ---
test('SMS parser uses the canonical geoMapper coordinate function', () => {
  const points = [
    'FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai North',
    'Lat: 11.6015 Lon: 76.4569',
    'Latitude=11.6365, Longitude=76.4928',
    'FSI Fire Alert: Lat 11.6204, Lon 76.4844, Mudumalai North',
  ];
  for (const text of points) {
    const parsed = sms.parseFsiSms(text);
    assert(parsed.isValid === true, `should be valid: ${text}`);
    const lat = Number(text.match(/Lat(?:itude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i)[1]);
    const lon = Number(text.match(/Lon(?:gitude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i)[1]);
    const expected = geo.latLonToGrid(lat, lon);
    assert(
      parsed.x === expected.x && parsed.y === expected.y,
      `mapping mismatch for ${text}: got (${parsed.x},${parsed.y}), expected (${expected.x},${expected.y})`,
    );
  }
});

test('SMS parser rejects malformed coordinates without fallback cell', () => {
  for (const text of [
    'FSI Fire Alert: no coords here',
    'Lat abc Lon xyz',
    '',
    'Lat: 11.4102',
  ]) {
    const parsed = sms.parseFsiSms(text);
    assert(parsed.isValid === false, `should be invalid: ${text}`);
    assert(parsed.x == null && parsed.y == null, `invalid SMS must not return fallback cell: ${JSON.stringify(parsed)}`);
  }
});

test('SMS parser rejects out-of-sector coordinates without fallback cell', () => {
  for (const text of [
    'FSI Fire Alert: Lat 11.5000, Lon 76.9000, Outside',
    'FSI Fire Alert: Lat 11.6000, Lon 76.4750, Just Outside South',
    'FSI Fire Alert: Lat 11.6190, Lon 76.4932, Just Outside East',
    'FSI Fire Alert: Lat 11.4102, Lon 76.6950, Ooty town is outside the Mudumalai-04 sector',
  ]) {
    const parsed = sms.parseFsiSms(text);
    assert(parsed.isValid === false, `should be out-of-sector: ${text}`);
    assert(parsed.x == null && parsed.y == null, `out-of-sector SMS must not return fallback cell: ${JSON.stringify(parsed)}`);
  }
});

test('SMS parser boundary coordinates map inside the grid', () => {
  const sw = sms.parseFsiSms('Lat: 11.601 Lon: 76.4564');
  assert(sw.isValid === true, 'south-west corner should be valid');
  assert(sw.x === 0 && sw.y === 39, `SW corner got (${sw.x},${sw.y})`);
  const ne = sms.parseFsiSms('Lat: 11.637 Lon: 76.4931');
  assert(ne.isValid === true, 'north-east corner should be valid');
  assert(ne.x === 39 && ne.y === 0, `NE corner got (${ne.x},${ne.y})`);
});

for (const result of results) {
  if (result.ok) console.log(`PASS ${result.name}`);
  else console.log(`FAIL ${result.name}: ${result.error}`);
}
if (failed) {
  console.error(`\n${failed} Phase 1 safety test(s) failed.`);
  process.exitCode = 1;
} else {
  console.log(`\nAll ${results.length} Phase 1 safety tests passed.`);
}
