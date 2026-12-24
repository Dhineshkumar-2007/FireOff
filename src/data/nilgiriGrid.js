// [MEMBER 1] Nilgiri 40x40 Terrain, Elevation & Fuel Dataset
// 4 km x 4 km Mudumalai-04 forested sector at 100 m resolution per cell.
//
// Elevation is REAL NASA SRTM 1-arcsecond data (src/data/sectorElevation.js).
// Fuel/water/safe-exit classes are a MODELLED scenario layer (not observed
// land cover) used by the local digital twin.

import { SECTOR_ELEVATIONS, SECTOR_ELEVATION_META } from './sectorElevation.js';

export const GRID_SIZE = 40;

const CELL_M = 100; // meters per cell

export const SECTOR_TERRAIN_META = {
  sector: 'Mudumalai-04',
  elevationSource: SECTOR_ELEVATION_META.source,
  elevationSourceUrl: SECTOR_ELEVATION_META.sourceUrl,
  elevationLicense: SECTOR_ELEVATION_META.license,
  elevationBounds: SECTOR_ELEVATION_META.bounds,
  fuelModel: 'MODELLED_SCENARIO_FUEL',
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function sectorElevation(x, y, size) {
  const sourceSize = SECTOR_ELEVATIONS.length;
  if (size === sourceSize) {
    return SECTOR_ELEVATIONS[y][x];
  }
  const sx = clamp(Math.round((x / Math.max(1, size - 1)) * (sourceSize - 1)), 0, sourceSize - 1);
  const sy = clamp(Math.round((y / Math.max(1, size - 1)) * (sourceSize - 1)), 0, sourceSize - 1);
  return SECTOR_ELEVATIONS[sy][sx];
}

function fuelForCell(x, y, size) {
  // Modelled scenario fuel assignment by flank (not observed land cover).
  let fuel;
  if (x < 14) {
    fuel = 'eucalyptus';
  } else if (x > 26) {
    fuel = 'shola';
  } else {
    fuel = 'grassland';
  }

  // No synthetic watercourse is inserted. Hydrography must come from a
  // verified water dataset before it is represented as a natural firebreak.

  // Modelled road access / safe exit points.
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

  return Math.round(((Math.atan(maxGrade) * 180) / Math.PI) * 100) / 100;
}

export function createNilgiriGrid(size = GRID_SIZE) {
  const grid = [];

  // Pass 1: real SRTM elevation + modelled fuel + base state.
  for (let y = 0; y < size; y++) {
    const row = [];
    for (let x = 0; x < size; x++) {
      row.push({
        x,
        y,
        elevation: sectorElevation(x, y, size),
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
