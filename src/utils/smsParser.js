/**
 * FSI SMS Parser
 * Extracts fire coordinates from raw Forest Survey of India (FSI) SMS alerts
 * and maps them to the 40x40 Mudumalai-04 grid (100m/cell, 4km x 4km sector)
 * using the single canonical coordinate mapper in utils/geoMapper.js.
 *
 * Invalid or out-of-sector messages are rejected: no fallback cell is ever
 * returned, so callers cannot accidentally load an unverified ignition.
 */

import { SECTOR_BBOX, latLonToGrid } from './geoMapper.js';

export { SECTOR_BBOX };

function toNumber(value) {
  if (value == null) return NaN;
  const n = Number(String(value).trim());
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Parse an FSI SMS alert and map coordinates to grid indices.
 *
 * Supported examples:
 *   "FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai North"
 *   "Lat: 11.619 Lon: 76.475"
 *
 * @param {string} smsText
 * @returns {{ x:number|null, y:number|null, rawLat:number|null, rawLon:number|null, isValid:boolean, reason:string|null }}
 */
export function parseFsiSms(smsText) {
  const text = String(smsText ?? '');

  // Extract latitude/longitude with flexible separators/labels.
  // Handles: "Lat 11.6114, Lon 76.4752", "Lat: 11.6114 Lon:76.4752", "Latitude=..."
  const latMatch = text.match(/\bLat(?:itude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);
  const lonMatch = text.match(/\bLon(?:gitude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);

  const rawLat = latMatch ? toNumber(latMatch[1]) : null;
  const rawLon = lonMatch ? toNumber(lonMatch[1]) : null;

  if (!Number.isFinite(rawLat) || !Number.isFinite(rawLon)) {
    return {
      x: null,
      y: null,
      rawLat: null,
      rawLon: null,
      isValid: false,
      reason: 'INVALID_FORMAT',
    };
  }

  const cell = latLonToGrid(rawLat, rawLon);
  if (!cell) {
    return {
      x: null,
      y: null,
      rawLat,
      rawLon,
      isValid: false,
      reason: 'OUT_OF_SECTOR',
    };
  }

  return {
    x: cell.x,
    y: cell.y,
    rawLat,
    rawLon,
    isValid: true,
    reason: null,
  };
}
