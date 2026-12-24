import test from 'node:test';
import assert from 'node:assert/strict';

import { parseFsiSms } from '../../src/utils/smsParser.js';

test('parses a valid in-sector FSI alert without inventing coordinates', () => {
  const result = parseFsiSms('FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai Grassland Edge');
  assert.equal(result.isValid, true);
  assert.equal(result.rawLat, 11.6114);
  assert.equal(result.rawLon, 76.4752);
  assert.equal(Number.isInteger(result.x), true);
  assert.equal(Number.isInteger(result.y), true);
  assert.equal(result.reason, null);
});

test('rejects malformed alerts with no fallback cell', () => {
  const result = parseFsiSms('Fire somewhere near the ridge');
  assert.equal(result.isValid, false);
  assert.equal(result.reason, 'INVALID_FORMAT');
  assert.equal(result.x, null);
  assert.equal(result.y, null);
});

test('rejects out-of-sector coordinates explicitly', () => {
  const result = parseFsiSms('FSI Fire Alert: Lat 11.4042, Lon 76.6912, Ooty town');
  assert.equal(result.isValid, false);
  assert.equal(result.reason, 'OUT_OF_SECTOR');
  assert.equal(result.x, null);
  assert.equal(result.y, null);
  assert.equal(result.rawLat, 11.4042);
});
