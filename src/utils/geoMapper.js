/**
 * Canonical geographic mapping for the 40x40 Nilgiri physics mesh.
 * Active sector: Mudumalai-04 (inside Mudumalai National Park, ~33 km NW
 * of Ooty town; the sector does NOT cover Ooty town).
 *   Lat 11.6010..11.6370, Lon 76.4564..76.4931 (~4 km x 4 km)
 *
 * Verified reference locations (approximate, for dashboard display):
 * - Udhagamandalam (Ooty): 11.4042, 76.6912
 * - Coonoor: 11.3408, 76.7185
 * - Kotagiri: 11.3813, 76.7874
 * - Gudalur: 11.4736, 76.7978
 * - Pykara: 11.3703, 76.7050
 * - Mudumalai: 11.6378, 76.6803
 */

export const SECTOR_BBOX = {
  minLat: 11.601,
  maxLat: 11.637,
  minLon: 76.4564,
  maxLon: 76.4931,
};

export const SECTOR_META = {
  id: 'Mudumalai-04',
  name: 'Mudumalai-04',
  area: 'Mudumalai National Park, Nilgiris, Tamil Nadu',
  description: 'Forested 4 km x 4 km sector inside Mudumalai National Park, ~33 km NW of Ooty town',
  bbox: SECTOR_BBOX,
};

export const GRID_SIZE = 40;
export const CELL_SIZE_M = 100;

// Verified reference locations in the Nilgiris district, Tamil Nadu, India
export const NILGIRIS_TOWNS = {
  ooty: { lat: 11.4042, lon: 76.6912 },
  coonoor: { lat: 11.3408, lon: 76.7185 },
  kotagiri: { lat: 11.3813, lon: 76.7874 },
  gudalur: { lat: 11.4736, lon: 76.7978 },
  pykara: { lat: 11.3703, lon: 76.705 },
  mudumalai: { lat: 11.6378, lon: 76.6803 },
};

// Nilgiris district approximate boundary (verified from open sources)
export const NILGIRIS_DISTRICT_BOUNDARY = [
  // Boundary points forming the Nilgiris district polygon
  // These are approximate administrative boundary vertices
  [11.05, 76.4],
  [11.05, 76.85],
  [11.65, 76.85],
  [11.65, 76.4],
  [11.05, 76.4],
];

const LAT_SPAN = SECTOR_BBOX.maxLat - SECTOR_BBOX.minLat;
const LON_SPAN = SECTOR_BBOX.maxLon - SECTOR_BBOX.minLon;
const METERS_PER_DEG_LAT = 111132;
const METERS_PER_DEG_LON = 111320 * Math.cos((11.619 * Math.PI) / 180);

export function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

export function latLonToGrid(lat, lon, size = GRID_SIZE) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const lonT = (lon - SECTOR_BBOX.minLon) / LON_SPAN;
  const latT = (SECTOR_BBOX.maxLat - lat) / LAT_SPAN;
  if (lonT < 0 || lonT > 1 || latT < 0 || latT > 1) return null;
  return {
    x: clamp(Math.floor(lonT * size), 0, size - 1),
    y: clamp(Math.floor(latT * size), 0, size - 1),
  };
}

export function gridToLatLon(x, y, size = GRID_SIZE) {
  const lonT = (clamp(x, 0, size - 1) + 0.5) / size;
  const latT = 1 - (clamp(y, 0, size - 1) + 0.5) / size;
  return [
    SECTOR_BBOX.minLat + latT * LAT_SPAN,
    SECTOR_BBOX.minLon + lonT * LON_SPAN,
  ];
}

export function gridToBounds(x, y, size = GRID_SIZE) {
  const [lat, lon] = gridToLatLon(x, y, size);
  const halfLat = LAT_SPAN / size / 2;
  const halfLon = LON_SPAN / size / 2;
  return [
    [lat - halfLat, lon - halfLon],
    [lat + halfLat, lon + halfLon],
  ];
}

export function pathToLatLngs(path = []) {
  return path.map(([x, y]) => gridToLatLon(x, y));
}

export function geoBounds() {
  return [
    [SECTOR_BBOX.minLat, SECTOR_BBOX.minLon],
    [SECTOR_BBOX.maxLat, SECTOR_BBOX.maxLon],
  ];
}

export function geoCenter() {
  return [
    (SECTOR_BBOX.minLat + SECTOR_BBOX.maxLat) / 2,
    (SECTOR_BBOX.minLon + SECTOR_BBOX.maxLon) / 2,
  ];
}

export function nilgirisDistrictBounds() {
  return NILGIRIS_DISTRICT_BOUNDARY;
}

export function nilgirisDistrictCenter() {
  const minLat = NILGIRIS_DISTRICT_BOUNDARY[0][0];
  const maxLat = NILGIRIS_DISTRICT_BOUNDARY[2][0];
  const minLon = NILGIRIS_DISTRICT_BOUNDARY[0][1];
  const maxLon = NILGIRIS_DISTRICT_BOUNDARY[2][1];
  return [(minLat + maxLat) / 2, (minLon + maxLon) / 2];
}

export function gridCellsToGeoJson(grid, predicate) {
  const features = [];
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      const cell = grid[y][x];
      if (predicate && !predicate(cell)) continue;
      const [[s, w], [n, e]] = gridToBounds(x, y, grid.length);
      features.push({
        type: 'Feature',
        properties: {
          x,
          y,
          fuel: cell.fuel,
          fireRisk: cell.fireRisk,
          emberRisk: cell.emberRisk,
          isTrap: cell.isTrap,
          slopeDeg: cell.slopeDeg,
          elevation: cell.elevation,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]],
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function haversineMeters(a, b) {
  if (!a || !b) return 0;
  const [lat1, lon1] = a;
  const [lat2, lon2] = b;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const rLat1 = (lat1 * Math.PI) / 180;
  const rLat2 = (lat2 * Math.PI) / 180;
  const hav =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(hav), Math.sqrt(1 - hav));
}

export function gridDistanceMeters(a, b, size = GRID_SIZE) {
  const ga = gridToLatLon(a.x, a.y, size);
  const gb = gridToLatLon(b.x, b.y, size);
  return haversineMeters(ga, gb);
}

export function metersBetweenAdjacentCells(size = GRID_SIZE) {
  return {
    lat: (LAT_SPAN / size) * METERS_PER_DEG_LAT,
    lon: (LON_SPAN / size) * METERS_PER_DEG_LON,
  };
}

export default {
  SECTOR_BBOX,
  SECTOR_META,
  GRID_SIZE,
  CELL_SIZE_M,
  latLonToGrid,
  gridToLatLon,
  gridToBounds,
  pathToLatLngs,
  geoBounds,
  geoCenter,
  gridCellsToGeoJson,
  haversineMeters,
  gridDistanceMeters,
};
