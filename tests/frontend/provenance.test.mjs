import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PROVENANCE,
  classifyModelStatus,
  formatProvenance,
  isRouteVerifiedSafe,
  localDemoModelInfo,
  modeInfo,
} from '../../src/utils/provenance.js';

test('valuation modes are visibly distinct', () => {
  assert.equal(modeInfo('simulation').code, 'MODE_B');
  assert.equal(modeInfo('real').code, 'MODE_A');
  assert.match(modeInfo('real').description, /Observed incidents and prediction layers are separated/);
  assert.match(modeInfo('simulation').description, /SIMULATED/);
});

test('demo model is never reported as validated', () => {
  const demo = classifyModelStatus({
    model_status: 'DEMO_MODEL',
    data_status: 'SYNTHETIC_DEMO',
    validated_on_nilgiris: false,
  });
  assert.equal(demo.code, 'DEMO_MODEL');
  assert.equal(demo.validated, false);
  assert.equal(demo.demo, true);
  assert.equal(demo.trainingDataIsReal, false);
  assert.match(demo.badge, /NOT VALIDATED/);

  // Even a mislabelled flag cannot promote synthetic demo data.
  const trainedDemo = classifyModelStatus({
    model_status: 'TRAINED_MODEL',
    data_provenance: 'SYNTHETIC_DEMO',
    validated_on_nilgiris: true,
  });
  assert.equal(trainedDemo.code, 'VALIDATED_MODEL');
  assert.equal(trainedDemo.trainingDataIsReal, false);
});

test('trained model without validation is clearly labelled unvalidated', () => {
  const unvalidated = classifyModelStatus({
    model_status: 'TRAINED_MODEL',
    data_provenance: 'HISTORICAL',
    validated_on_nilgiris: false,
  });
  assert.equal(unvalidated.code, 'UNVALIDATED_MODEL');
  assert.equal(unvalidated.validated, false);
  assert.match(unvalidated.badge, /NOT VALIDATED/);

  const validated = classifyModelStatus({
    model_status: 'TRAINED_MODEL',
    data_provenance: 'HISTORICAL',
    validated_on_nilgiris: true,
  });
  assert.equal(validated.code, 'VALIDATED_MODEL');
  assert.equal(validated.validated, true);
});

test('missing checkpoint is untrained and unknown provenance is explicit', () => {
  const missing = classifyModelStatus(null);
  assert.equal(missing.code, 'UNTRAINED_MODEL');
  assert.equal(missing.tone, 'danger');
  assert.equal(formatProvenance('nonsense'), formatProvenance(PROVENANCE.UNKNOWN));
  assert.match(formatProvenance('SYNTHETIC_DEMO'), /never real observations/);
});

test('local browser model is labelled demo, uncalibrated, seed weights', () => {
  const info = localDemoModelInfo('deterministic-fallback', false);
  assert.equal(info.status, 'DEMO_MODEL');
  assert.equal(info.dataProvenance, 'SYNTHETIC_DEMO');
  assert.equal(info.validatedOnNilgiris, false);
  assert.equal(info.calibrated, false);
  assert.equal(info.confidence, null);
  assert.match(info.weightsDescription, /never trained/);
});

test('only SAFE route status counts as verified safe', () => {
  assert.equal(isRouteVerifiedSafe('SAFE'), true);
  assert.equal(isRouteVerifiedSafe('WARNING'), false);
  assert.equal(isRouteVerifiedSafe('REQUIRES_VERIFICATION'), false);
  assert.equal(isRouteVerifiedSafe('UNSAFE'), false);
  assert.equal(isRouteVerifiedSafe(undefined), false);
});
