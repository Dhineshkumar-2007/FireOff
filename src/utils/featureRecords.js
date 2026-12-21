import { gridToLatLon } from './geoMapper.js';

const LAND_COVER = {
  eucalyptus: 'eucalyptus',
  shola: 'shola',
  grassland: 'grassland',
  water: 'water',
  safe_exit: 'other',
};

/**
 * Convert the local Nilgiri grid into ML inference records.
 * Weather fields come from operator controls, never from an invented live feed.
 */
export function gridToFeatureRecords(grid, weather = {}, options = {}) {
  const records = [];
  if (!Array.isArray(grid)) return records;

  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y] || [];
    for (let x = 0; x < row.length; x += 1) {
      const cell = row[x];
      if (!cell || cell.fuel === 'water') continue;
      const { lat, lon } = gridToLatLon(x, y);
      records.push({
        cell_id: `${x}:${y}`,
        latitude: lat,
        longitude: lon,
        observation_time: null,
        temperature_c: weather.temperatureC ?? null,
        relative_humidity: weather.relativeHumidity ?? null,
        wind_speed_kmh: weather.windSpeed ?? 0,
        wind_direction_deg: weather.windDeg ?? 0,
        rainfall_mm: weather.rainfallMm ?? null,
        consecutive_dry_days: weather.dryDays ?? null,
        elevation_m: cell.elevation,
        slope_deg: cell.slopeDeg,
        aspect_deg: (cell.elevation * 7 + x * 11) % 360,
        land_cover: LAND_COVER[cell.fuel] || 'other',
        vegetation_index: cell.fuel === 'shola' ? 0.72 : cell.fuel === 'eucalyptus' ? 0.48 : 0.36,
        vegetation_dryness: cell.fuel === 'eucalyptus' ? 0.78 : cell.fuel === 'grassland' ? 0.6 : 0.34,
        previous_fire: options.previousFire ?? 0,
        historical_fire_density: Math.min(1, (cell.fireRisk || 0) + (cell.emberRisk || 0) * 0.3),
        seasonal_fire_frequency: options.seasonalFrequency ?? 0,
        distance_to_historical_incident_m: options.historyDistanceM ?? 5000,
        prediction_horizon_days: options.horizonDays ?? 7,
        simulated_input: Boolean(options.simulatedInput),
      });
    }
  }
  return records;
}

/** Convert API predictions into a 2D probability grid for the map layer. */
export function predictionsToGrid(predictions, size) {
  const layer = Array.from({ length: size }, () => Array(size).fill(0));
  if (!Array.isArray(predictions)) return layer;
  predictions.forEach((prediction) => {
    const [xRaw, yRaw] = String(prediction.cell_id || '').split(':');
    const x = Number(xRaw);
    const y = Number(yRaw);
    if (Number.isInteger(x) && Number.isInteger(y) && y >= 0 && y < size && x >= 0 && x < size) {
      layer[y][x] = prediction.probability || 0;
    }
  });
  return layer;
}
