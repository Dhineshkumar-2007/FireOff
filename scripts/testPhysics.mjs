import { createNilgiriGrid, GRID_SIZE } from '../src/data/nilgiriGrid.js';
import { simulateFire } from '../src/engine/firePhysics.js';

function countGrid(grid) {
  let activeFire = 0;
  let emberRisk = 0;
  let traps = 0;
  let maxFire = 0;
  let maxEmber = 0;
  let water = 0;
  let safeExit = 0;

  for (const row of grid) {
    for (const cell of row) {
      if (cell.fireRisk >= 0.6) activeFire++;
      if (cell.emberRisk >= 0.15) emberRisk++;
      if (cell.isTrap) traps++;
      if (cell.fireRisk > maxFire) maxFire = cell.fireRisk;
      if (cell.emberRisk > maxEmber) maxEmber = cell.emberRisk;
      if (cell.fuel === 'water') water++;
      if (cell.fuel === 'safe_exit') safeExit++;
    }
  }

  return { activeFire, emberRisk, traps, maxFire, maxEmber, water, safeExit };
}

function riskChar(cell) {
  if (cell.fuel === 'water') return '~';
  if (cell.fuel === 'safe_exit') return 'E';
  if (cell.isTrap) return 'X';
  if (cell.fireRisk >= 0.8) return '#';
  if (cell.fireRisk >= 0.6) return '@';
  if (cell.fireRisk >= 0.35) return 'o';
  if (cell.fireRisk >= 0.12) return '.';
  if (cell.emberRisk >= 0.5) return '*';
  if (cell.emberRisk >= 0.2) return ':';
  return ' ';
}

function renderAscii(grid, { origin, title }) {
  const size = grid.length;
  const header = '    ' + Array.from({ length: size }, (_, x) => String(x % 10)).join('');
  const lines = [];
  lines.push(title);
  lines.push(header);
  for (let y = 0; y < size; y++) {
    let line = String(y).padStart(2, ' ') + ' |';
    for (let x = 0; x < size; x++) {
      if (origin && origin.x === x && origin.y === y) {
        line += 'O';
      } else {
        line += riskChar(grid[y][x]);
      }
    }
    line += '|';
    lines.push(line);
  }
  lines.push(header);
  lines.push('Legend: O=origin #=>=0.8 @=active(>=0.6) o=med .=low *=ember>=0.5 :=ember>=0.2 X=trap ~=water E=safe_exit');
  return lines.join('\n');
}

function sampleCells(grid, coords) {
  return coords.map(({ x, y }) => {
    const c = grid[y][x];
    return {
      x: c.x,
      y: c.y,
      elevation: c.elevation,
      slopeDeg: c.slopeDeg,
      fuel: c.fuel,
      fireRisk: +c.fireRisk.toFixed(3),
      emberRisk: +c.emberRisk.toFixed(3),
      isTrap: c.isTrap,
    };
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

// ---- Main ----
const baseGrid = createNilgiriGrid();
assert(baseGrid.length === GRID_SIZE, `grid height should be ${GRID_SIZE}`);
assert(baseGrid[0].length === GRID_SIZE, `grid width should be ${GRID_SIZE}`);

// Schema check
const sample = baseGrid[10][20];
const requiredKeys = ['x', 'y', 'elevation', 'slopeDeg', 'fuel', 'fireRisk', 'emberRisk', 'isTrap'];
for (const k of requiredKeys) {
  assert(Object.prototype.hasOwnProperty.call(sample, k), `cell missing key: ${k}`);
}
assert(sample.x === 20 && sample.y === 10, 'cell coordinates should match position');

// Terrain sanity checks
const valley = baseGrid[39][10];
const ridge = baseGrid[0][10];
assert(ridge.elevation > valley.elevation, 'ridge should be higher than valley');
assert(Math.abs(valley.elevation - 1900) < 40, `valley elevation near 1900, got ${valley.elevation}`);
assert(Math.abs(ridge.elevation - 2350) < 40, `ridge elevation near 2350, got ${ridge.elevation}`);

// Canyon check (centerline should be lower than flank at same row)
const canyonCenter = baseGrid[14][20];
const canyonFlank = baseGrid[14][16];
assert(canyonFlank.elevation - canyonCenter.elevation > 20, `canyon should be carved (flank ${canyonFlank.elevation} vs center ${canyonCenter.elevation})`);
assert(canyonFlank.slopeDeg > 10, `canyon wall should be steep, got ${canyonFlank.slopeDeg} deg`);

// Fuel checks
assert(baseGrid[20][5].fuel === 'eucalyptus', 'western flank should be eucalyptus');
assert(baseGrid[20][35].fuel === 'shola', 'eastern flank should be shola');
// (20,20) is on the diagonal stream (abs(20 - 19) == 1), so pick a central non-stream cell.
const centralGrass = baseGrid[20][22]; // abs(22 - (39-20)) = abs(22-19)=3 -> grassland
assert(centralGrass.fuel === 'grassland', `central slope should be grassland (unless stream), got ${centralGrass.fuel}`);
const streamCell = baseGrid[10][29]; // x=29, y=10 => abs(29 - (39-10)) = abs(29-29)=0
assert(streamCell.fuel === 'water', `diagonal stream cell (29,10) should be water, got ${streamCell.fuel}`);
assert(baseGrid[37][4].fuel === 'safe_exit', 'safe exit at (4,37)');
assert(baseGrid[37][35].fuel === 'safe_exit', 'safe exit at (35,37)');

console.log('=== Nilgiri Grid Sanity ===');
console.log(`Grid: ${GRID_SIZE}x${GRID_SIZE}`);
console.log(`Valley (10,39) elev: ${valley.elevation}m | Ridge (10,0) elev: ${ridge.elevation}m`);
console.log(`Canyon center (20,14) elev: ${canyonCenter.elevation}m slope: ${canyonCenter.slopeDeg}deg`);
console.log(`Canyon flank  (16,14) elev: ${canyonFlank.elevation}m slope: ${canyonFlank.slopeDeg}deg`);
console.log('');

// Simulation: origin in lower ravine area so upslope wind (N, 0deg) pushes fire up the chimney.
const origin = { x: 20, y: 26 };
const windDeg = 0;
const windSpeed = 25;
const times = [0, 30, 60];

let prevActive = -1;
for (const minutes of times) {
  const t0 = Date.now();
  const sim = simulateFire(baseGrid, origin, windDeg, windSpeed, minutes);
  const dt = Date.now() - t0;
  const counts = countGrid(sim);

  console.log(`=== Simulation t=${minutes} min | wind=${windDeg}deg speed=${windSpeed}km/h | origin=(${origin.x},${origin.y}) ===`);
  console.log(`  runtime: ${dt}ms`);
  console.log(`  active fire cells (fireRisk>=0.6): ${counts.activeFire}`);
  console.log(`  ember-risk cells (emberRisk>=0.15): ${counts.emberRisk}`);
  console.log(`  trap cells (isTrap): ${counts.traps}`);
  console.log(`  maxFireRisk: ${counts.maxFire.toFixed(3)} | maxEmberRisk: ${counts.maxEmber.toFixed(3)}`);
  console.log(`  water cells: ${counts.water} | safe_exit cells: ${counts.safeExit}`);

  // Key samples around ravine / origin / downwind
  const samples = sampleCells(sim, [
    origin,
    { x: 20, y: 22 }, // upslope in ravine
    { x: 20, y: 18 }, // further upslope in ravine
    { x: 20, y: 14 }, // mid ravine
    { x: 16, y: 14 }, // ravine wall
    { x: 24, y: 14 }, // ravine wall
    { x: 10, y: 20 }, // west eucalyptus flank
    { x: 30, y: 20 }, // east shola flank
    { x: 4, y: 37 },  // safe exit
  ]);
  console.log('  samples:');
  for (const s of samples) {
    console.log(`    (${s.x},${s.y}) fuel=${s.fuel.padEnd(10)} elev=${String(s.elevation).padStart(7)} slope=${String(s.slopeDeg).padStart(5)} fire=${s.fireRisk.toFixed(3)} ember=${s.emberRisk.toFixed(3)} trap=${s.isTrap}`);
  }

  console.log('');
  console.log(renderAscii(sim, { origin, title: `ASCII map t=${minutes}min (origin O at ${origin.x},${origin.y})` }));
  console.log('');

  // Monotonicity / sanity assertions
  assert(counts.activeFire >= 1, `t=${minutes}: should have at least the origin burning`);
  if (prevActive >= 0) {
    assert(counts.activeFire >= prevActive, `t=${minutes}: active fire should not shrink vs previous step (${counts.activeFire} < ${prevActive})`);
  }
  prevActive = counts.activeFire;
}

// Extra check: pure function (baseGrid not mutated)
const baseOrigin = baseGrid[origin.y][origin.x];
assert(baseOrigin.fireRisk === 0 && baseOrigin.emberRisk === 0 && baseOrigin.isTrap === false, 'simulateFire must not mutate baseGrid');

// Determinism check
const a = simulateFire(baseGrid, origin, windDeg, windSpeed, 30);
const b = simulateFire(baseGrid, origin, windDeg, windSpeed, 30);
let diff = 0;
for (let y = 0; y < GRID_SIZE; y++) {
  for (let x = 0; x < GRID_SIZE; x++) {
    if (a[y][x].fireRisk !== b[y][x].fireRisk || a[y][x].emberRisk !== b[y][x].emberRisk || a[y][x].isTrap !== b[y][x].isTrap) diff++;
  }
}
assert(diff === 0, 'simulateFire should be deterministic');

console.log('ALL CHECKS PASSED');
