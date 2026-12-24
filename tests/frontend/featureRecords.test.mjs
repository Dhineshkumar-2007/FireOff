import test from 'node:test';
import assert from 'node:assert/strict';

import { gridToFeatureRecords, predictionsToGrid } from '../../src/utils/featureRecords.js';
import { GRID_SIZE } from '../../src/utils/geoMapper.js';

function smallGrid() {
  return [
    [
      { fuel: 'grassland', elevation: 1000, slopeDeg: 5 },
      { fuel: 'water', elevation: 990, slopeDeg: 0 },
    ],
    [
      { fuel: 'eucalyptus', elevation: 1100, slopeDeg: 15 },
      { fuel: 'shola', elevation: 1080, slopeDeg: 8 },
    ],
  ];
}

test('unprovided weather stays null and never becomes fabricated observation', () => {
  const records = gridToFeatureRecords(smallGrid(), {}, { simulatedInput: true });
  assert.equal(records.length, 3); // water cell skipped
  for (const record of records) {
    assert.equal(record.temperature_c, null);
    assert.equal(record.relative_humidity, null);
    assert.equal(record.rainfall_mm, null);
    assert.equal(record.consecutive_dry_days, null);
    assert.equal(record.observation_time, null);
  }
  assert.equal(records.every((record) => record.simulated_input === true), true);
  assert.equal(records.some((record) => record.land_cover === 'water'), false);
});

test('operator supplied weather is carried through with provenance flag', () => {
  const records = gridToFeatureRecords(
    smallGrid(),
    { temperatureC: 31, relativeHumidity: 42, windSpeed: 18, windDeg: 270, dryDays: 9 },
    { simulatedInput: false },
  );
  assert.equal(records[0].temperature_c, 31);
  assert.equal(records[0].relative_humidity, 42);
  assert.equal(records[0].wind_speed_kmh, 18);
  assert.equal(records[0].wind_direction_deg, 270);
  assert.equal(records[0].consecutive_dry_days, 9);
  assert.equal(records[0].simulated_input, false);
});

test('predictionsToGrid maps cell ids and ignores invalid ids', () => {
  const grid = predictionsToGrid(
    [
      { cell_id: '0:0', probability: 0.8 },
      { cell_id: '2:1', probability: 0.4 },
      { cell_id: 'bad', probability: 0.9 },
      { cell_id: '99:99', probability: 0.9 },
    ],
    GRID_SIZE,
  );
  assert.equal(grid[0][0], 0.8);
  assert.equal(grid[1][2], 0.4);
  assert.equal(grid[0][1], 0);
  assert.equal(grid.length, GRID_SIZE);
});
