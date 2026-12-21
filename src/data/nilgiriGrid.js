// [MEMBER 1] Nilgiri 40x40 Terrain, Elevation & Fuel Dataset
// 4km x 4km Ooty/Nilgiris mountain sector at 100m resolution per cell.

export const GRID_SIZE = 40;

const CELL_M = 100; // meters per cell

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function computeElevation(x, y, size) {
  // Base elevation rises realistically from valley floor (1900m at y = 39)
  // up to high ridge (2350m at y = 0).
  const t = (size - 1 - y) / (size - 1);
  let elevation = 1900 + t * 450;

  // Gentle deterministic undulation for natural-looking slopes.
  elevation += Math.sin(x * 0.28) * 10;
  elevation += Math.cos(y * 0.22) * 7;
  elevation += Math.sin((x + y) * 0.12) * 5;

  // Carve a realistic V-shaped canyon/ravine ("chimney") in the upper-middle
  // slope (x = 16..24, y = 4..24) with steep side walls.
  if (x >= 16 && x <= 24 && y >= 4 && y <= 24) {
    const centerX = 20;
    const centerY = 14;
    const halfHeight = 10;
    const verticalTaper = clamp(1 - Math.abs(y - centerY) / halfHeight, 0, 1);
    // Smooth the taper so the ravine mouth/crest blends naturally.
    const smoothTaper = verticalTaper * verticalTaper * (3 - 2 * verticalTaper);

    const dist = Math.abs(x - centerX); // 0..4
    const maxDist = 4;
    const lateral = clamp(1 - dist / maxDist, 0, 1); // 1 at center, 0 at edges

    // V profile: deepest at centerline, steep walls toward flanks.
    // 38m per lateral step yields ~20.8deg walls at 100m resolution.
    const carve = 38 * (maxDist - dist) * smoothTaper;

    // Slightly raise the outer lips to accentuate the chimney walls.
    const lip = dist === 4 ? 6 * smoothTaper : 0;

    elevation = elevation - carve + lip;
  }

  return Math.round(elevation * 100) / 100;
}

function fuelForCell(x, y, size) {
  // Base Nilgiri micro-biome assignment by flank.
  let fuel;
  if (x < 14) {
    // Western/left flank: volatile eucalyptus plantation.
    fuel = 'eucalyptus';
  } else if (x > 26) {
    // Eastern/right flank: damp native shola cloud forest (natural barrier).
    fuel = 'shola';
  } else {
    // Central slopes: montane grassland.
    fuel = 'grassland';
  }

  // Diagonal mountain stream acts as a natural firebreak.
  if (Math.abs(x - ((size - 1) - y)) <= 1) {
    fuel = 'water';
  }

  // Base road access / safe exit points.
  if ((x === 4 && y === 37) || (x === 35 && y === 37)) {
    fuel = 'safe_exit';
  }

  return fuel;
}

function computeSlopeDeg(grid, x, y, size) {
  const center = grid[y][x].elevation;
  let maxGrade = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;

      const neighborElev = grid[ny][nx].elevation;
      const horizontalDist = Math.sqrt(dx * dx + dy * dy) * CELL_M;
      const grade = Math.abs(neighborElev - center) / horizontalDist;
      if (grade > maxGrade) maxGrade = grade;
    }
  }

  return Math.round((Math.atan(maxGrade) * 180) / Math.PI * 100) / 100;
}

export function createNilgiriGrid(size = GRID_SIZE) {
  const grid = [];

  // Pass 1: elevation + fuel + base state.
  for (let y = 0; y < size; y++) {
    const row = [];
    for (let x = 0; x < size; x++) {
      row.push({
        x,
        y,
        elevation: computeElevation(x, y, size),
        slopeDeg: 0,
        fuel: fuelForCell(x, y, size),
        fireRisk: 0,
        emberRisk: 0,
        isTrap: false,
      });
    }
    grid.push(row);
  }

  // Pass 2: pre-compute local terrain steepness from neighboring elevations.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      grid[y][x].slopeDeg = computeSlopeDeg(grid, x, y, size);
    }
  }

  return grid;
}
