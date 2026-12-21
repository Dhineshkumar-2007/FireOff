/**
 * [MEMBER 2] FSI SMS Parser
 * Extracts fire coordinates from raw Forest Survey of India (FSI) SMS alerts
 * and maps them to the 40x40 Nilgiri grid (100m/cell, 4km x 4km sector).
 */

export const OOTY_BBOX = {
  minLat: 11.39,
  maxLat: 11.43,
  minLon: 76.675,
  maxLon: 76.715,
};

export const DEFAULT_GRID_CELL = { x: 20, y: 28 };

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function toNumber(value) {
  if (value == null) return NaN;
  const n = Number(String(value).trim());
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Parse an FSI SMS alert and map coordinates to grid indices.
 *
 * Supported examples:
 *   "FSI Fire Alert: Lat 11.4102, Lon 76.6950, Nilgiris North"
 *   "Lat: 11.41 Lon: 76.69"
 *
 * Mapping (4km x 4km Ooty bounding box):
 * - Lat 11.3900..11.4300 (south -> north) maps to y 39..0
 * - Lon 76.6750..76.7150 (west  -> east)  maps to x 0..39
 *
 * @param {string} smsText
 * @returns {{ x:number, y:number, rawLat:number|null, rawLon:number|null, isValid:boolean }}
 */
export function parseFsiSms(smsText) {
  const text = String(smsText ?? '');

  // Extract latitude/longitude with flexible separators/labels.
  // Handles: "Lat 11.4102, Lon 76.6950", "Lat: 11.4102 Lon:76.6950", "Latitude=..."
  const latMatch = text.match(/\bLat(?:itude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);
  const lonMatch = text.match(/\bLon(?:gitude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);

  const rawLat = latMatch ? toNumber(latMatch[1]) : null;
  const rawLon = lonMatch ? toNumber(lonMatch[1]) : null;

  const hasCoords = Number.isFinite(rawLat) && Number.isFinite(rawLon);
  const inBounds =
    hasCoords &&
    rawLat >= OOTY_BBOX.minLat &&
    rawLat <= OOTY_BBOX.maxLat &&
    rawLon >= OOTY_BBOX.minLon &&
    rawLon <= OOTY_BBOX.maxLon;

  if (!inBounds) {
    return {
      x: DEFAULT_GRID_CELL.x,
      y: DEFAULT_GRID_CELL.y,
      rawLat: hasCoords ? rawLat : null,
      rawLon: hasCoords ? rawLon : null,
      isValid: false,
    };
  }

  const latSpan = OOTY_BBOX.maxLat - OOTY_BBOX.minLat; // 0.04
  const lonSpan = OOTY_BBOX.maxLon - OOTY_BBOX.minLon; // 0.04

  // Normalize to 0..1 within bbox.
  const lonNorm = (rawLon - OOTY_BBOX.minLon) / lonSpan; // west->east
  const latNorm = (rawLat - OOTY_BBOX.minLat) / latSpan; // south->north

  // Map to 0..39 grid indices.
  // x: west->east, y: north->south (y=0 is northern ridge/top row).
  const x = clamp(Math.round(lonNorm * 39), 0, 39);
  const y = clamp(Math.round((1 - latNorm) * 39), 0, 39);

  return {
    x,
    y,
    rawLat,
    rawLon,
    isValid: true,
  };
}
