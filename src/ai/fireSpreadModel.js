/**
 * [LOCAL DEMO ENGINE] On-device Fire-Spread Surrogate — seed-weight MLP
 *
 * IMPORTANT PROVENANCE:
 * - This is a small TensorFlow.js MLP with hand-set deterministic seed weights.
 *   It is NOT trained on Nilgiris field/fire data, NOT calibrated, and NOT a
 *   validated wildfire-spread model. Status is always DEMO_MODEL
 *   (data provenance SYNTHETIC_DEMO, validated_on_nilgiris: false).
 * - The canonical fire-spread simulation for decision support lives in the
 *   backend (`backend/app/simulation/fire_simulator.py`). This browser model is
 *   a local scenario fallback so the digital twin works offline.
 * - "errors"/"uncertainty" here are heuristic scenario diagnostics, not
 *   statistical confidence intervals.
 *
 * Closed-loop additions (simulation only):
 *   - Heuristic uncertainty map (`uncertainty` grid) grows in dense fog/smoke
 *     sectors where visual / satellite visibility is blocked.
 *   - `assimilateThermalObservations()` blends SIMULATED thermal recon
 *     readings into the heatmap for scenario feedback.
 *
 * Runtime has ZERO external API calls:
 *   1. Deterministic seed weights are embedded (works instantly / Airplane Mode).
 *   2. A locally served model JSON may replace them after loadFireModel();
 *      unless that JSON explicitly declares calibration + Nilgiris validation,
 *      it is still labelled DEMO_MODEL / not validated.
 */

import * as tf from '@tensorflow/tfjs';

export const FIRE_FEATURE_NAMES = [
  'elevation_diff',
  'slope_deg',
  'wind_alignment',
  'wind_speed',
  'fuel_eucalyptus',
  'fuel_shola',
  'fuel_grassland',
  'time_step',
];

export const FIRE_OUTPUT_NAMES = ['burnProbability', 'emberSpotProbability'];

export const MODEL_URL = `${import.meta.env?.BASE_URL || '/'}models/fire_predictor/model.json`;

const HIDDEN_UNITS = 12;
const INPUT_UNITS = FIRE_FEATURE_NAMES.length;
const OUTPUT_UNITS = FIRE_OUTPUT_NAMES.length;

// Physics-informed hidden feature priors. Noise is deterministic so the fallback
// is reproducible across devices and offline sessions.
const HIDDEN_PRIORS = [
  [0.00, 0.00, 1.50, 0.70, 0.00, 0.00, 0.00, 0.20], // downwind alignment
  [1.20, 0.40, 0.00, 0.10, 0.00, 0.00, 0.00, 0.20], // upslope / elevation gain
  [0.00, 0.00, 0.00, 0.00, 1.20, 0.00, 0.00, 0.10], // eucalyptus volatile oils
  [0.00, 0.00, 0.00, 0.00, 0.00, 0.00, 1.00, 0.10], // grassland surface fuel
  [0.00, 0.00, 0.20, 0.50, 0.00, 0.00, 0.00, 0.90], // time x wind exposure
  [0.00, 0.00, -1.30, 0.10, 0.00, 0.00, 0.00, 0.00], // upwind suppression
  [0.00, 0.00, 0.00, 0.00, 0.00, 1.20, 0.00, 0.00], // damp shola barrier
  [0.00, 1.40, 0.00, 0.00, 0.00, 0.00, 0.00, 0.00], // steep ground penalty
  [0.60, 0.00, 0.70, 0.30, 0.00, 0.00, 0.00, 0.30], // upslope + tailwind
  [0.00, 0.00, 0.00, 1.10, 0.00, 0.00, 0.00, 0.20], // wind speed magnitude
  [0.20, 0.10, 0.10, 0.10, 0.20, 0.00, 0.20, 0.20], // neutral background
  [0.00, 0.00, 0.00, 0.00, 0.40, 0.60, 0.10, 0.00], // low/flame-resistant fuels
];

const HIDDEN_BIAS_PRIORS = [-0.15, -0.10, -0.05, -0.05, -0.35, -0.05, -0.05, -0.50, -0.20, -0.40, -0.20, -0.50];

const OUTPUT_PRIORS = [
  [1.20, 1.80],
  [0.70, 0.40],
  [0.90, 0.80],
  [0.60, 0.35],
  [1.10, 0.70],
  [-1.30, -1.50],
  [-1.60, -1.80],
  [-0.40, -0.20],
  [0.35, 0.30],
  [0.25, 0.90],
  [0.10, 0.00],
  [-0.30, -0.40],
];

const OUTPUT_BIAS_PRIORS = [-1.40, -2.00];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jitter(value, rng, amount) {
  return Math.round((value + (rng() - 0.5) * amount) * 1000) / 1000;
}

function clampN(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

export function createSeedModel() {
  const rng = mulberry32(0x5eed42);
  return {
    format: 'vr-fire-mlp-v1',
    name: 'nilgiri_fire_predictor_deterministic_seed',
    version: 1,
    // Not a performance metric: seed weights have never been trained or
    // evaluated, so no numeric confidence is reported.
    confidence: null,
    confidence_label: 'NOT_CALIBRATED',
    calibrated: false,
    validated_on_nilgiris: false,
    data_provenance: 'SYNTHETIC_DEMO',
    model_status: 'DEMO_MODEL',
    features: FIRE_FEATURE_NAMES,
    outputs: FIRE_OUTPUT_NAMES,
    hiddenActivation: 'relu',
    outputActivation: 'sigmoid',
    hidden: [
      {
        weights: HIDDEN_PRIORS.map((row) => row.map((v) => jitter(v, rng, 0.12))),
        biases: HIDDEN_BIAS_PRIORS.map((v) => jitter(v, rng, 0.06)),
      },
    ],
    output: [
      {
        weights: [
          OUTPUT_PRIORS.map((row) => jitter(row[0], rng, 0.08)),
          OUTPUT_PRIORS.map((row) => jitter(row[1], rng, 0.08)),
        ],
        biases: OUTPUT_BIAS_PRIORS.map((v) => jitter(v, rng, 0.04)),
      },
    ],
  };
}

function normaliseModel(model) {
  if (!model || model.format !== 'vr-fire-mlp-v1') {
    throw new Error('Unsupported fire model format');
  }
  if (!Array.isArray(model.hidden) || !Array.isArray(model.output)) {
    throw new Error('Fire model is missing layer definitions');
  }
  const hidden = model.hidden.map((layer) => ({
    weights: tf.tensor2d(layer.weights.flat(), [layer.weights.length, INPUT_UNITS], 'float32'),
    bias: tf.tensor1d(layer.biases ?? [layer.bias], 'float32'),
  }));
  const outLayer = model.output[0];
  const output = [
    {
      weights: tf.tensor2d(outLayer.weights.flat(), [OUTPUT_UNITS, HIDDEN_UNITS], 'float32'),
      bias: tf.tensor1d(outLayer.biases ?? [outLayer.bias], 'float32'),
    },
  ];
  return { hidden, output };
}

const state = {
  source: 'deterministic-fallback',
  confidence: null,
  calibrated: false,
  validatedOnNilgiris: false,
  dataProvenance: 'SYNTHETIC_DEMO',
  modelStatus: 'DEMO_MODEL',
  inferenceMs: 0,
  loaded: false,
  lastError: null,
  tensors: null,
};

function ensureTensors(force = false) {
  if (state.tensors && !force) return state.tensors;
  if (state.tensors) {
    state.tensors.hidden.forEach((l) => {
      l.weights.dispose();
      l.bias.dispose();
    });
    state.tensors.output.forEach((l) => {
      l.weights.dispose();
      l.bias.dispose();
    });
  }
  const model = force ? state.model : state.model || createSeedModel();
  state.tensors = normaliseModel(model);
  return state.tensors;
}

// Initialise synchronously so simulateFire() can run on the first render.
state.model = createSeedModel();
ensureTensors();

/**
 * Load a locally hosted trained model (no network API). If missing/invalid the
 * deterministic seed model stays active, so Airplane Mode execution is unchanged.
 */
export async function loadFireModel(url = MODEL_URL) {
  try {
    const response = await fetch(url, { cache: 'force-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const candidate = await response.json();
    // Validate shapes before swapping live weights.
    const probe = normaliseModel(candidate);
    [...probe.hidden, ...probe.output].forEach((l) => {
      l.weights.dispose();
      l.bias.dispose();
    });
    state.model = candidate;
    state.source = candidate.name || 'local-model';
    // Trust only an explicit self-description of calibration + Nilgiris
    // validation; anything else stays DEMO_MODEL / uncalibrated.
    const explicitlyValidated =
      candidate.validated_on_nilgiris === true && candidate.calibrated === true;
    state.calibrated = explicitlyValidated;
    state.validatedOnNilgiris = explicitlyValidated;
    state.modelStatus = explicitlyValidated ? 'TRAINED_MODEL' : 'DEMO_MODEL';
    state.dataProvenance = candidate.data_provenance || 'SYNTHETIC_DEMO';
    state.confidence =
      explicitlyValidated && Number.isFinite(Number(candidate.confidence))
        ? Number(candidate.confidence)
        : null;
    state.loaded = true;
    state.lastError = null;
    ensureTensors(true);
  } catch (error) {
    state.source = 'deterministic-fallback';
    state.confidence = null;
    state.calibrated = false;
    state.validatedOnNilgiris = false;
    state.modelStatus = 'DEMO_MODEL';
    state.dataProvenance = 'SYNTHETIC_DEMO';
    state.loaded = false;
    state.lastError = error?.message || String(error);
  }
  return getFireModelInfo();
}

export function getFireModelInfo() {
  return {
    source: state.source,
    status: state.modelStatus,
    modelStatus: state.modelStatus,
    dataProvenance: state.dataProvenance,
    validatedOnNilgiris: state.validatedOnNilgiris,
    calibrated: state.calibrated,
    confidence: state.confidence,
    confidenceLabel: state.confidence == null ? 'NOT_CALIBRATED' : 'CALIBRATED',
    inferenceMs: state.inferenceMs,
    loaded: state.loaded,
    lastError: state.lastError,
    features: [...FIRE_FEATURE_NAMES],
    outputs: [...FIRE_OUTPUT_NAMES],
    hiddenUnits: HIDDEN_UNITS,
  };
}

/** Batched TFJS MLP forward pass. Returns flat [burn, ember, burn, ember, ...]. */
function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function predictFeatureBatch(features) {
  const tensors = ensureTensors();
  const started = nowMs();

  const output = tf.tidy(() => {
    let activation = tf.tensor2d(features, [features.length, INPUT_UNITS], 'float32');
    tensors.hidden.forEach((layer) => {
      activation = tf.relu(tf.add(tf.matMul(activation, tf.transpose(layer.weights)), layer.bias));
    });
    const outLayer = tensors.output[0];
    const logits = tf.add(tf.matMul(activation, tf.transpose(outLayer.weights)), outLayer.bias);
    const burnLogits = tf.slice(logits, [0, 0], [features.length, 1]);
    const emberLogits = tf.slice(logits, [0, 1], [features.length, 1]);
    return tf.stack([tf.sigmoid(burnLogits), tf.sigmoid(emberLogits)], 1);
  });

  const flat = Array.from(output.dataSync());
  output.dispose();
  state.inferenceMs = Math.round((nowMs() - started) * 100) / 100;
  return flat;
}

/**
 * Deterministic dense-fog / smoke field. Fog banks drift with the wind and a
 * smoke plume extends downwind of the ignition, hiding cells from visual and
 * satellite sensors. Outside fog mode a thinner residual smoke haze remains.
 */
function buildFogField({ size, origin, windDeg, windSpeed, fogMode }) {
  const fog = Array.from({ length: size }, () => Array(size).fill(0));
  const rad = (windDeg * Math.PI) / 180;
  const wind = { x: Math.sin(rad), y: -Math.cos(rad) };
  const shift = Math.min(4, Math.max(0, windSpeed / 15));
  const sx = wind.x * shift;
  const sy = wind.y * shift;
  const densityScale = fogMode ? 1 : 0.34;

  const banks = [
    { x: size * 0.5 + sx, y: size * 0.36 + sy, radius: size * 0.22, strength: 1.0 },
    { x: size * 0.28 - sx * 0.4, y: size * 0.22 + sy * 0.5, radius: size * 0.16, strength: 0.82 },
    { x: size * 0.76 + sx * 0.5, y: size * 0.64 + sy * 0.6, radius: size * 0.18, strength: 0.74 },
  ];

  const ox = origin?.x ?? size * 0.5;
  const oy = origin?.y ?? size * 0.7;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bank = 0;
      for (const b of banks) {
        const dist = Math.hypot(x - b.x, y - b.y);
        if (dist > b.radius) continue;
        const contribution = b.strength * (1 - dist / b.radius);
        if (contribution > bank) bank = contribution;
      }

      // Wind-driven smoke plume downwind of the fire origin.
      let plume = 0;
      const dx = x - ox;
      const dy = y - oy;
      const along = dx * wind.x + dy * wind.y;
      if (along > 0) {
        const cross = Math.abs(-dx * wind.y + dy * wind.x);
        const crossFalloff = 1 - cross / (2.5 + along * 0.3);
        const alongFalloff = 1 - along / (size * 0.72);
        plume = clampN(crossFalloff * alongFalloff, 0, 1) * 0.72;
      }

      // Deterministic terrain-hugging ripple.
      const ripple = 0.08 * (0.5 + 0.5 * Math.sin(x * 0.53 + y * 0.29));
      const base = fogMode ? 0.07 : 0.02;
      const raw = Math.max(bank, plume) * 0.92 + ripple + base;
      fog[y][x] = Math.round(clampN(raw * densityScale, 0, 1) * 1000) / 1000;
    }
  }

  return fog;
}

/**
 * Build an uncertainty map from predictive probabilities and a fog/smoke field.
 * High entropy burn probabilities, ember spotting ambiguity and fog banks all
 * raise uncertainty; clear terrain with confident predictions stays low.
 */
function computeUncertaintyGrid({ burn, ember, fog, size, fogMode }) {
  const uncertainty = Array.from({ length: size }, () => Array(size).fill(0));
  let sum = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const b = clampN(burn?.[y]?.[x] ?? 0, 0, 1);
      const e = clampN(ember?.[y]?.[x] ?? 0, 0, 1);
      const entropy = 4 * b * (1 - b);
      const fogValue = clampN(fog?.[y]?.[x] ?? 0, 0, 1);
      const dataUncertainty = entropy * 0.56 + e * 0.3;
      const fogUncertainty = fogValue * (fogMode ? 0.92 : 0.48);
      const value = clampN(
        Math.max(dataUncertainty, fogUncertainty) + fogValue * dataUncertainty * 0.42,
        0,
        1,
      );
      uncertainty[y][x] = Math.round(value * 1000) / 1000;
      sum += value;
    }
  }

  return { uncertainty, mean: size ? sum / (size * size) : 0 };
}

function inferOriginFromProbabilities(burn, ember) {
  let best = { x: 0, y: 0, value: -1 };
  for (let y = 0; y < burn.length; y++) {
    for (let x = 0; x < burn[y].length; x++) {
      const value = (burn[y][x] ?? 0) * 0.7 + (ember?.[y]?.[x] ?? 0) * 0.3;
      if (value > best.value) best = { x, y, value };
    }
  }
  return { x: best.x, y: best.y };
}

/**
 * Build an uncertainty map for callers that already hold burn/ember heatmaps
 * (e.g. legacy `simulateFire` outputs or standalone agents).
 */
export function buildUncertaintyMap({
  burn,
  ember,
  size,
  fogMode = false,
  windDeg = 0,
  windSpeed = 15,
  origin = null,
}) {
  const n = size || burn?.length || ember?.length || 0;
  if (!n || !Array.isArray(burn)) {
    return { uncertainty: [], fog: [], mean: 0 };
  }
  const resolvedOrigin = origin || inferOriginFromProbabilities(burn, ember);
  const fog = buildFogField({ size: n, origin: resolvedOrigin, windDeg, windSpeed, fogMode });
  const { uncertainty, mean } = computeUncertaintyGrid({ burn, ember, fog, size: n, fogMode });
  return { uncertainty, fog, mean: round2(mean) };
}

/** Summarise an uncertainty grid for telemetry / metrics views. */
export function summarizeUncertainty(uncertaintyGrid) {
  if (!Array.isArray(uncertaintyGrid) || !uncertaintyGrid.length) {
    return { mean: 0, total: 0, highCells: 0, scannedCells: 0, cells: 0 };
  }
  let sum = 0;
  let highCells = 0;
  let scannedCells = 0;
  let cells = 0;
  for (const row of uncertaintyGrid) {
    for (const value of row) {
      const v = clampN(Number(value) || 0, 0, 1);
      sum += v;
      cells += 1;
      if (v >= 0.35) highCells += 1;
      if (v <= 0.001) scannedCells += 1;
    }
  }
  return {
    mean: cells ? Math.round((sum / cells) * 10000) / 10000 : 0,
    total: Math.round(sum * 100) / 100,
    highCells,
    scannedCells,
    cells,
  };
}

/**
 * Closed-loop feedback: assimilate thermal reconnaissance observations into a
 * prediction heatmap. Scanned cells collapse to 0 uncertainty and blend toward
 * the observed burn/ember readings; adjacent cells receive a damped update.
 */
export function assimilateThermalObservations(heatmap, observations = [], options = {}) {
  if (!heatmap?.burn?.length) return heatmap;
  const size = heatmap.burn.length;
  const blend = clampN(Number(options.blend ?? 0.68), 0, 1);
  const neighborBlend = clampN(Number(options.neighborBlend ?? 0.32), 0, 1);

  const burn = heatmap.burn.map((row) => [...row]);
  const ember = (heatmap.ember || []).map((row) => [...row]);
  const baseUncertainty = heatmap.uncertainty?.length
    ? heatmap.uncertainty.map((row) => [...row])
    : Array.from({ length: size }, () => Array(size).fill(0));
  const uncertainty = baseUncertainty.map((row) => [...row]);

  const before = summarizeUncertainty(baseUncertainty);
  const scanned = new Set();
  let applied = 0;

  for (const obs of observations) {
    if (!obs) continue;
    const ox = Math.round(Number(obs.x));
    const oy = Math.round(Number(obs.y));
    if (!Number.isFinite(ox) || !Number.isFinite(oy)) continue;
    if (oy < 0 || oy >= size || ox < 0 || ox >= (burn[oy]?.length ?? 0)) continue;

    const observedBurn = clampN(Number(obs.burn ?? obs.burnProbability ?? burn[oy][ox] ?? 0), 0, 1);
    const observedEmber = clampN(Number(obs.ember ?? obs.emberProbability ?? ember?.[oy]?.[ox] ?? 0), 0, 1);
    scanned.add(`${ox},${oy}`);
    applied += 1;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = ox + dx;
        const y = oy + dy;
        if (y < 0 || y >= size || x < 0 || x >= (burn[y]?.length ?? 0)) continue;
        const isCenter = dx === 0 && dy === 0;
        const spatial = isCenter ? 1 : dx === 0 || dy === 0 ? 0.5 : 0.25;
        const weight = isCenter ? blend : blend * neighborBlend * spatial;

        burn[y][x] = Math.round(clampN(burn[y][x] * (1 - weight) + observedBurn * weight, 0, 1) * 1000) / 1000;
        ember[y][x] = Math.round(clampN((ember[y]?.[x] ?? 0) * (1 - weight) + observedEmber * weight, 0, 1) * 1000) / 1000;

        if (isCenter) {
          // A verified thermal reading fully resolves this cell's uncertainty.
          uncertainty[y][x] = 0;
        } else {
          uncertainty[y][x] = Math.round(
            clampN((uncertainty[y][x] ?? 0) * (1 - 0.55 * spatial), 0, 1) * 1000,
          ) / 1000;
        }
      }
    }
  }

  const after = summarizeUncertainty(uncertainty);
  const reductionPercent = before.mean > 0
    ? Math.round(((before.mean - after.mean) / before.mean) * 10000) / 100
    : 0;

  return {
    ...heatmap,
    burn,
    ember,
    uncertainty,
    fog: heatmap.fog,
    calibration: {
      source: 'thermal_recon_feedback',
      appliedObservations: applied,
      scannedCells: [...scanned],
      uncertaintyBefore: before.mean,
      uncertaintyAfter: after.mean,
      uncertaintyReductionPercent: Math.max(0, reductionPercent),
      blend,
    },
    uncertaintyReductionPercent: Math.max(0, reductionPercent),
  };
}

/**
 * Predict AI heatmaps across the whole grid in one tensor batch.
 *
 * @param {object} options
 * @param {Array<Array<object>>} options.grid - base or simulated terrain grid
 * @param {{x:number,y:number}} options.origin - ignition cell
 * @param {number} options.windDeg - direction wind blows TO (0 = north/up)
 * @param {number} options.windSpeed - km/h
 * @param {number} options.minutes - prediction horizon
 * @param {boolean} [options.fogMode] - dense fog / smoke visibility blocked
 */
export function predictFireGrid({
  grid,
  origin,
  windDeg = 0,
  windSpeed = 15,
  minutes = 30,
  fogMode = false,
}) {
  const size = grid?.length ?? 0;
  if (!size) {
    return {
      burn: [],
      ember: [],
      uncertainty: [],
      fog: [],
      confidence: null,
      confidenceLabel: 'NOT_CALIBRATED',
      calibrated: false,
      validatedOnNilgiris: false,
      modelStatus: 'DEMO_MODEL',
      dataProvenance: 'SYNTHETIC_DEMO',
      inferenceMs: 0,
      source: state.source,
    };
  }

  const ox = Math.max(0, Math.min(size - 1, Math.round(origin?.x ?? 0)));
  const oy = Math.max(0, Math.min(size - 1, Math.round(origin?.y ?? 0)));
  const originCell = grid[oy][ox];

  const rad = (windDeg * Math.PI) / 180;
  const wind = { x: Math.sin(rad), y: -Math.cos(rad) };
  const speedN = Math.max(0, Math.min(1, windSpeed / 60));
  const timeN = Math.max(0, Math.min(1, minutes / 120));

  const features = [];
  const coordinates = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cell = grid[y][x];
      const dx = x - ox;
      const dy = y - oy;
      const dist = Math.hypot(dx, dy) || 1;
      const alignment = (dx * wind.x + dy * wind.y) / dist;

      features.push([
        (cell.elevation - originCell.elevation) / 100,
        cell.slopeDeg / 45,
        Math.max(-1, Math.min(1, alignment)),
        speedN,
        cell.fuel === 'eucalyptus' ? 1 : 0,
        cell.fuel === 'shola' ? 1 : 0,
        cell.fuel === 'grassland' ? 1 : 0,
        timeN,
      ]);
      coordinates.push([x, y]);
    }
  }

  const flat = predictFeatureBatch(features);
  const burn = Array.from({ length: size }, () => Array(size).fill(0));
  const ember = Array.from({ length: size }, () => Array(size).fill(0));

  coordinates.forEach(([x, y], i) => {
    const b = Math.max(0, Math.min(1, flat[i * 2] ?? 0));
    const e = Math.max(0, Math.min(1, flat[i * 2 + 1] ?? 0));
    burn[y][x] = b;
    ember[y][x] = e;
  });

  // Step A closed-loop output: dense fog / smoke grows the heuristic
  // uncertainty map (not a calibrated probabilistic uncertainty estimate).
  const fog = buildFogField({ size, origin: { x: ox, y: oy }, windDeg, windSpeed, fogMode });
  const { uncertainty, mean: meanUncertainty } = computeUncertaintyGrid({
    burn,
    ember,
    fog,
    size,
    fogMode,
  });

  return {
    burn,
    ember,
    uncertainty,
    fog,
    uncertaintyMean: round2(meanUncertainty),
    confidence: state.confidence,
    confidenceLabel: state.confidence == null ? 'NOT_CALIBRATED' : 'CALIBRATED',
    calibrated: state.calibrated,
    validatedOnNilgiris: state.validatedOnNilgiris,
    modelStatus: state.modelStatus,
    dataProvenance: state.dataProvenance,
    inferenceMs: state.inferenceMs,
    source: state.source,
    fogMode,
  };
}

export default {
  loadFireModel,
  getFireModelInfo,
  predictFeatureBatch,
  predictFireGrid,
  buildUncertaintyMap,
  summarizeUncertainty,
  assimilateThermalObservations,
  createSeedModel,
  FIRE_FEATURE_NAMES,
  FIRE_OUTPUT_NAMES,
};
