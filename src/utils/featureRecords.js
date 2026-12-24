import { gridToLatLon } from './geoMapper.js';

const LAND_COVER = {
  eucalyptus: 'eucalyptus',
  shola: 'shola',
  grassland: 'grassland',
  water: 'water',
  safe_exit: 'other',
};

/**
 * Convert the local Nilgiri grid into forecast inference records.
 *
 * Weather fields come only from operator-supplied values (null when not
 * provided; never an invented live feed). Elevation is the bundled SRTM
 * surface. Modelled scenario layers (fuel class, vegetation proxies, derived
 * aspect/history features) are only included when `includeModelledFeatures`
 * is true; real-data mode leaves them null for the backend to impute and flag.
 */
export function gridToFeatureRecords(grid, weather = {}, options = {}) {
  const records = [];
  if (!Array.isArray(grid)) return records;
  const includeModelled = options.includeModelledFeatures !== false;

  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y] || [];
    for (let x = 0; x < row.length; x += 1) {
      const cell = row[x];
      if (!cell) continue;
      if (includeModelled && cell.fuel === 'water') continue;
      const [lat, lon] = gridToLatLon(x, y);
      const record = {
        cell_id: `${x}:${y}`,
        latitude: lat,
        longitude: lon,
        observation_time: null,
        temperature_c: weather.temperatureC ?? null,
        relative_humidity: weather.relativeHumidity ?? null,
        wind_speed_kmh: weather.windSpeed ?? null,
        wind_direction_deg: weather.windDeg ?? null,
        rainfall_mm: weather.rainfallMm ?? null,
        consecutive_dry_days: weather.dryDays ?? null,
        elevation_m: cell.elevation ?? null,
        slope_deg: cell.slopeDeg ?? null,
        prediction_horizon_days: options.horizonDays ?? 7,
        simulated_input: Boolean(options.simulatedInput),
      };
      if (includeModelled) {
        record.aspect_deg = (cell.elevation * 7 + x * 11) % 360;
        record.land_cover = LAND_COVER[cell.fuel] || 'other';
        record.vegetation_index = cell.fuel === 'shola' ? 0.72 : cell.fuel === 'eucalyptus' ? 0.48 : 0.36;
        record.vegetation_dryness = cell.fuel === 'eucalyptus' ? 0.78 : cell.fuel === 'grassland' ? 0.6 : 0.34;
        record.previous_fire = options.previousFire ?? 0;
        record.historical_fire_density = Math.min(1, (cell.fireRisk || 0) + (cell.emberRisk || 0) * 0.3);
        record.seasonal_fire_frequency = options.seasonalFrequency ?? 0;
        record.distance_to_historical_incident_m = options.historyDistanceM ?? 5000;
      }
      records.push(record);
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
