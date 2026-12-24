/**
 * Shared provenance / mode labelling helpers.
 *
 * Pure functions so they can be unit-tested in Node without a browser.
 * These strings are deliberately explicit: the interface must never present
 * synthetic/demo outputs as observed data or validated model performance.
 */

export const PROVENANCE = Object.freeze({
  OBSERVED: 'OBSERVED',
  EXTERNAL_API: 'EXTERNAL_API',
  HISTORICAL: 'HISTORICAL',
  OPERATOR_INPUT: 'OPERATOR_INPUT',
  MODEL_PREDICTION: 'MODEL_PREDICTION',
  SIMULATION: 'SIMULATION',
  SYNTHETIC_DEMO: 'SYNTHETIC_DEMO',
  CACHED: 'CACHED',
  UNKNOWN: 'UNKNOWN',
});

export const PROVENANCE_LABELS = Object.freeze({
  OBSERVED: 'OBSERVED — recorded detection / field reading',
  EXTERNAL_API: 'EXTERNAL_API — fetched from a configured live source',
  HISTORICAL: 'HISTORICAL — archived dataset or retained artifact report',
  OPERATOR_INPUT: 'OPERATOR_INPUT — entered or confirmed by an operator',
  MODEL_PREDICTION: 'MODEL_PREDICTION — model output, not an observation',
  SIMULATION: 'SIMULATION — digital-twin / scenario output',
  SYNTHETIC_DEMO: 'SYNTHETIC_DEMO — generated demo data, never real observations',
  CACHED: 'CACHED — stale snapshot from local cache',
  UNKNOWN: 'UNKNOWN — provenance not established',
});

export const MODE_DESCRIPTIONS = Object.freeze({
  simulation: {
    id: 'simulation',
    code: 'MODE_B',
    label: 'MODE B · DIGITAL TWIN',
    short: 'MODE B',
    description:
      'Scenario sandbox. Incidents, weather, terrain overrides and deployment plans are SIMULATED.',
  },
  real: {
    id: 'real',
    code: 'MODE_A',
    label: 'MODE A · REAL-DATA DECISION SUPPORT',
    short: 'MODE A',
    description:
      'Observed incidents and prediction layers are separated; backend model status and provenance are shown explicitly.',
  },
});

export function modeInfo(dataMode) {
  return MODE_DESCRIPTIONS[dataMode] || MODE_DESCRIPTIONS.simulation;
}

export function formatProvenance(value) {
  const key = String(value || 'UNKNOWN').toUpperCase();
  return PROVENANCE_LABELS[key] || PROVENANCE_LABELS.UNKNOWN;
}

/**
 * Interpret backend model status. A TRAINED_MODEL is only labelled validated
 * when `validated_on_nilgiris === true`; otherwise it is explicitly unvalidated.
 */
export function classifyModelStatus(status) {
  const raw = String(status?.model_status || 'UNTRAINED_MODEL').toUpperCase();
  const validated = status?.validated_on_nilgiris === true;
  const dataProvenance = String(status?.data_provenance || status?.data_status || 'UNKNOWN');
  const isDemo =
    raw === 'DEMO_MODEL' ||
    raw === 'DEMONSTRATION_ONLY' ||
    dataProvenance.includes('SYNTHETIC') ||
    dataProvenance.includes('DEMO');

  if (raw === 'DEMO_MODEL' || raw === 'DEMONSTRATION_ONLY') {
    return {
      code: 'DEMO_MODEL',
      label: 'DEMO_MODEL',
      badge: 'DEMO_MODEL · NOT VALIDATED',
      tone: 'warn',
      validated: false,
      demo: true,
      provenance: dataProvenance,
      trainingDataIsReal: false,
    };
  }
  if (raw === 'TRAINED_MODEL' && validated) {
    return {
      code: 'VALIDATED_MODEL',
      label: 'VALIDATED_MODEL',
      badge: 'TRAINED_MODEL · VALIDATED ON NILGIRIS',
      tone: 'ok',
      validated: true,
      demo: isDemo,
      provenance: dataProvenance,
      trainingDataIsReal: !isDemo,
    };
  }
  if (raw === 'TRAINED_MODEL') {
    return {
      code: 'UNVALIDATED_MODEL',
      label: 'TRAINED_MODEL',
      badge: 'TRAINED_MODEL · NOT VALIDATED ON NILGIRIS',
      tone: 'warn',
      validated: false,
      demo: isDemo,
      provenance: dataProvenance,
      trainingDataIsReal: !isDemo,
    };
  }
  return {
    code: 'UNTRAINED_MODEL',
    label: 'UNTRAINED_MODEL',
    badge: 'UNTRAINED_MODEL · NO CHECKPOINT',
    tone: 'danger',
    validated: false,
    demo: isDemo,
    provenance: dataProvenance,
    trainingDataIsReal: false,
  };
}

/**
 * Label the built-in browser demo model. It is never a validated detector.
 */
export function localDemoModelInfo(source, loaded = false) {
  return {
    source: source || 'deterministic-fallback',
    status: 'DEMO_MODEL',
    dataProvenance: 'SYNTHETIC_DEMO',
    validatedOnNilgiris: false,
    calibrated: false,
    confidence: null,
    confidenceLabel: 'NOT_CALIBRATED',
    weightsDescription: loaded
      ? 'local model JSON (not validated on Nilgiris)'
      : 'hand-set deterministic seed weights (never trained)',
  };
}

export function isRouteVerifiedSafe(routeStatus) {
  return String(routeStatus || '').toUpperCase() === 'SAFE';
}
