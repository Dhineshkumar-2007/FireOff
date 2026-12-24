import test from 'node:test';
import assert from 'node:assert/strict';

import { createNilgiriGrid } from '../../src/data/nilgiriGrid.js';
import {
  predictOccurrenceRiskGrid,
  rothermelSpreadRateMPerMin,
  simulateRothermelArrivalGrid,
} from '../../src/engine/rothermel.js';

const grid = createNilgiriGrid();

test('scenario terrain has no synthetic diagonal water break', () => {
  assert.equal(grid.flat().some((cell) => cell.fuel === 'water'), false);
});

test('Rothermel-form head spread responds to aligned wind', () => {
  const from = grid[28][20];
  const to = grid[27][20];
  const calm = rothermelSpreadRateMPerMin(from, to, 0, -1, {
    windSpeed: 0,
    windDeg: 0,
    fuelMoisturePct: 10,
  });
  const windy = rothermelSpreadRateMPerMin(from, to, 0, -1, {
    windSpeed: 35,
    windDeg: 0,
    fuelMoisturePct: 10,
  });
  assert.ok(calm > 0);
  assert.ok(windy > calm);
});

test('multiple ignition cells contribute to a terrain-aware arrival grid', () => {
  const result = simulateRothermelArrivalGrid(
    grid,
    [{ x: 20, y: 28 }, { x: 30, y: 20 }],
    { windSpeed: 20, windDeg: 90, relativeHumidity: 35, temperatureC: 32 },
    240,
  );
  assert.equal(result.arrival[28][20], 0);
  assert.equal(result.arrival[20][30], 0);
  assert.ok(Number.isFinite(result.arrival[20][29]));
});

test('occurrence susceptibility includes fuel and weather and leaves non-fuel cells at zero', () => {
  const dry = predictOccurrenceRiskGrid(grid, {
    temperatureC: 35,
    relativeHumidity: 20,
    rainfallMm: 0,
    dryDays: 25,
    windSpeed: 30,
  });
  const wet = predictOccurrenceRiskGrid(grid, {
    temperatureC: 18,
    relativeHumidity: 90,
    rainfallMm: 20,
    dryDays: 0,
    windSpeed: 5,
  });
  assert.equal(dry[20][20] > wet[20][20], true);
  assert.equal(dry[20][20] > dry[20][30], true);
  assert.equal(dry[37][4], 0);
  assert.ok(dry.flat().every((value) => Number.isFinite(value) && value >= 0 && value <= 1));
});
