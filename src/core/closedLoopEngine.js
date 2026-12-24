/**
 * [LOCAL SCENARIO CLOSED LOOP] Fire OFF — Deterministic Digital Twin Tick
 *
 * PROVENANCE: every output of this tick is SIMULATION. It is a local browser
 * fallback for offline scenario exploration, NOT the canonical decision-support
 * engine (backend `fire_simulator.py` / `allocator.py` / `route_safety.py`).
 * The local predictive model is a deterministic seed-weight demo MLP
 * (DEMO_MODEL, NOT_CALIBRATED, not validated on Nilgiris). Drone recon is a
 * deterministic rule-based heuristic, not MARL/RL. The deployment search is a
 * weighted-sum genetic heuristic, not NSGA-II.
 *
 * One tick executes four chained stages:
 *   Step A  PREDICT   — Rothermel-form surface spread with demo-MLP diagnostics
 *                       over the 40x40 fuel/elevation/slope grid and scenario weather
 *                       demo MLP supplies spotting and uncertainty diagnostics.
 *   Step B  RECON     — 3 simulated drones follow a deterministic information-
 *                       gain heuristic, collapse scanned uncertainty to 0, and
 *                       feed SIMULATED thermal readings into the local heatmap.
 *   Step C  OPTIMIZE  — weighted-sum genetic heuristic consumes the feedback-
 *                       adjusted scores with LCES-style constraints (no traps
 *                       or slope > 22°, natural barrier firelines, road-node
 *                       tanker placement, collision-free sectors and A* escape
 *                       checks). Local planning only — not certified safe.
 *   Step D  SYNC      — Each squad mission is packed into a compact Airplane
 *                       Mode state packet and cached in origin Cache Storage
 *                       (vite-plugin-pwa Workbox scope) + localStorage.
 *
 * Fully local and deterministic. All outputs are SIMULATED.
 */

import { simulateFireAI } from '../engine/firePhysics.js';
import { runAiOptimizer } from '../ai/resourceOptimizer.js';
import { runAutonomousAgents, runSquadSafetyAssessment } from '../ai/autonomousAgents.js';
import { assimilateThermalObservations, summarizeUncertainty } from '../ai/fireSpreadModel.js';
import {
  buildOfflineStatePacket,
  cacheOfflineState,
  estimateOfflineStateBytes,
} from './offlineSync.js';

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function round(value, digits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function countFogCells(fog, threshold = 0.15) {
  let count = 0;
  for (const row of fog || []) {
    for (const value of row || []) {
      if ((Number(value) || 0) >= threshold) count += 1;
    }
  }
  return count;
}

/**
 * Run a single closed-loop tick.
 *
 * @param {object} options
 * @param {Array<Array<object>>} options.baseGrid - 40x40 Nilgiri terrain grid
 * @param {{x:number,y:number}} options.fireOrigin
 * @param {number} [options.windDeg]
 * @param {number} [options.windSpeed]
 * @param {number} [options.minutes] - current elapsed minute (0..120)
 * @param {number} [options.horizonMinutes] - upfront containment prediction horizon
 * @param {boolean} [options.fogMode]
 * @param {object} [options.environment] - temperature, humidity, rain, dry days and fuel moisture
 * @param {Array<{x:number,y:number}>} [options.additionalIgnitions] - secondary/spot-fire cells
 * @param {number} [options.squadCount]
 * @param {number} [options.tankerCount]
 * @param {{x:number,y:number}} [options.deploymentOrigin]
 * @param {Array<object>|null} [options.availableSquads]
 * @param {number} [options.runId]
 * @param {number} [options.seed]
 * @param {number} [options.minutesAhead] - squad safety forecast horizon
 * @param {number} [options.droneSteps]
 * @param {string} [options.dataMode]
 * @param {boolean} [options.persistOffline]
 * @param {string|null} [options.generatedAt]
 */
export function runClosedLoopTick({
  baseGrid,
  fireOrigin,
  windDeg = 0,
  windSpeed = 25,
  minutes = 45,
  horizonMinutes = 60,
  fogMode = false,
  environment = {},
  additionalIgnitions = [],
  squadCount = 0,
  tankerCount = 0,
  deploymentOrigin = fireOrigin,
  availableSquads = null,
  runId = 0,
  seed = 0xa11ce,
  minutesAhead = 15,
  droneSteps = 12,
  dataMode = 'simulation',
  persistOffline = true,
  generatedAt = null,
} = {}) {
  if (!Array.isArray(baseGrid) || !baseGrid.length) {
    throw new Error('runClosedLoopTick requires a populated baseGrid');
  }
  const tickStarted = nowMs();
  const generatedIso = generatedAt || new Date().toISOString();
  const spreadOptions = { fogMode, environment, additionalIgnitions };

  // -------------------------------------------------------------------------
  // STEP A — Rothermel-form surface spread + demo-MLP diagnostics
  // -------------------------------------------------------------------------
  const rawCurrent = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, minutes, spreadOptions);
  const rawPredicted = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, horizonMinutes, spreadOptions);
  const rawUncertainty = summarizeUncertainty(rawCurrent.heatmap.uncertainty);
  const rawPredictedUncertainty = summarizeUncertainty(rawPredicted.heatmap.uncertainty);

  const stepA = {
    label: 'A · PREDICT (ROTHERMEL-FORM SPREAD + DEMO DIAGNOSTICS)',
    simulated: true,
    dataProvenance: 'SIMULATION',
    modelStatus: 'DEMO_MODEL',
    validatedOnNilgiris: false,
    calibrated: false,
    source: rawCurrent.heatmap.source,
    confidence: null,
    confidenceLabel: 'NOT_CALIBRATED',
    inferenceMs: rawCurrent.heatmap.inferenceMs,
    predictedInferenceMs: rawPredicted.heatmap.inferenceMs,
    cells: baseGrid.length * baseGrid.length,
    fogMode,
    fogCells: countFogCells(rawCurrent.heatmap.fog),
    uncertainty: rawUncertainty,
    predictedUncertainty: rawPredictedUncertainty,
    outputs: ['burnProbability', 'emberSpotProbability', 'uncertainty'],
  };

  // -------------------------------------------------------------------------
  // STEP B — Simulated rule-based drone recon + thermal feedback assimilation
  // -------------------------------------------------------------------------
  const recon = runAutonomousAgents({
    grid: rawCurrent.grid,
    fireHeatmap: rawCurrent.heatmap,
    squads: [],
    windDeg,
    windSpeed,
    fogMode,
    minutesAhead,
    steps: droneSteps,
    fireOrigin,
    uncertaintyGrid: rawCurrent.heatmap.uncertainty,
  });

  const observations = recon.observations || [];
  const feedbackCurrent = assimilateThermalObservations(rawCurrent.heatmap, observations, {
    blend: 0.6,
    neighborBlend: 0.3,
  });
  const feedbackPredicted = assimilateThermalObservations(rawPredicted.heatmap, observations, {
    blend: 0.42,
    neighborBlend: 0.25,
  });

  // Feedback-adjusted digital twins (scenario-only thermal assimilation):
  // the local heuristic envelope is re-shaped around simulated readings so the
  // local planner has updated scores.
  const calibratedCurrent = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, minutes, {
    ...spreadOptions,
    precomputedHeatmap: feedbackCurrent,
  });
  const calibratedPredicted = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, horizonMinutes, {
    ...spreadOptions,
    precomputedHeatmap: feedbackPredicted,
  });

  // Glance timeline: fire "now" vs fire in 30 minutes. Both are calibrated
  // with the same thermal observations so the two perimeters are comparable.
  const plus30Minutes = minutes + 30;
  const rawPlus30 = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, plus30Minutes, spreadOptions);
  const feedbackPlus30 = assimilateThermalObservations(rawPlus30.heatmap, observations, {
    blend: 0.42,
    neighborBlend: 0.25,
  });
  const calibratedPlus30 = simulateFireAI(
    baseGrid,
    fireOrigin,
    windDeg,
    windSpeed,
    plus30Minutes,
    {
      ...spreadOptions,
      precomputedHeatmap: feedbackPlus30,
    },
  );

  const calibratedUncertainty = summarizeUncertainty(calibratedCurrent.heatmap.uncertainty);
  const calibratedPredictedUncertainty = summarizeUncertainty(
    calibratedPredicted.heatmap.uncertainty,
  );
  // Arrival times are expressed relative to "now" (minutes until fire reaches
  // the cell from the current scenario time) so route safety compares them
  // against evacuation time starting at 0. Cells already reached are 0.
  const hazardArrivalGrid = Array.isArray(calibratedCurrent.arrivalGrid)
    ? calibratedCurrent.arrivalGrid.map((row) =>
        row.map((value) => {
          if (value === null || value === undefined) return null;
          const arrival = Number(value);
          if (!Number.isFinite(arrival)) return null;
          return round(Math.max(0, arrival - minutes), 1);
        }),
      )
    : null;

  // -------------------------------------------------------------------------
  // STEP C — Weighted-sum genetic heuristic consuming feedback-adjusted scores
  // -------------------------------------------------------------------------
  const optimizedPlan = runAiOptimizer(
    calibratedPredicted.grid,
    calibratedPredicted.heatmap,
    squadCount,
    tankerCount,
    {
      fireOrigin,
      deploymentOrigin,
      runId,
      seed,
      hazardArrivalGrid,
      uncertaintyGrid: calibratedPredicted.heatmap.uncertainty,
      availableSquads,
      generatedAt: generatedIso,
      safetyMarginMin: 10,
    },
  );

  // Final 15-minute ground safety forecast against the calibrated current grid.
  const safety = runSquadSafetyAssessment({
    grid: calibratedCurrent.grid,
    heatmap: calibratedCurrent.heatmap,
    squads: optimizedPlan.squads,
    minutesAhead,
    hazardArrivalGrid,
  });
  const riskBySquad = new Map((safety.squadRisks || []).map((risk) => [risk.squadId, risk]));
  const finalSquads = optimizedPlan.squads.map((squad) => {
    const risk = riskBySquad.get(squad.squadId);
    if (!risk) return squad;
    return {
      ...squad,
      risk: risk.risk,
      riskLevel: risk.level,
      lcesBreach: Boolean(risk.breach),
      safetyStatus: risk.safetyStatus,
      escapeRoute: risk.escapeRoute?.length ? risk.escapeRoute : squad.escapeRoute,
      safetyEscapeRoute: risk.escapeRoute?.length ? risk.escapeRoute : squad.escapeRoute,
      nextBearing: risk.bearing,
      escapeDistanceMeters: risk.escapeDistanceMeters,
      escapeAlertLevel: risk.level,
      estimatedFireArrivalMinutes:
        risk.estimatedFireArrivalMinutes ?? squad.estimatedFireArrivalMinutes ?? null,
      estimatedEvacuationTimeMinutes:
        risk.estimatedEvacuationTimeMinutes ?? squad.estimatedEvacuationTimeMinutes ?? null,
      safetyMarginMinutes: risk.safetyMarginMinutes ?? squad.safetyMarginMinutes ?? null,
    };
  });

  const plan = {
    ...optimizedPlan,
    squads: finalSquads,
    assignments: finalSquads,
    generatedAt: generatedIso,
    predictionFeedback: {
      thermalObservations: observations.length,
      currentUncertaintyBefore: feedbackCurrent.calibration?.uncertaintyBefore ?? 0,
      currentUncertaintyAfter: feedbackCurrent.calibration?.uncertaintyAfter ?? 0,
      currentReductionPercent: feedbackCurrent.calibration?.uncertaintyReductionPercent ?? 0,
      predictedReductionPercent: feedbackPredicted.calibration?.uncertaintyReductionPercent ?? 0,
      source: 'SIMULATED_THERMAL_RECON',
    },
  };

  const trappedSquads = safety.squadRisks.filter((risk) => risk.level === 'TRAP').length;
  const warnedSquads = safety.squadRisks.filter((risk) => risk.level === 'WARNING').length;
  const uncertaintyAfterCalibration = calibratedUncertainty.mean;
  const overallReductionPercent =
    rawUncertainty.mean > 0
      ? Math.max(0, round(((rawUncertainty.mean - uncertaintyAfterCalibration) / rawUncertainty.mean) * 100, 2))
      : 0;

  const agents = {
    ...recon,
    observations,
    squadRisks: safety.squadRisks,
    alerts: safety.alerts,
    uncertainty: {
      ...recon.uncertainty,
      before: round(rawUncertainty.mean, 4),
      after: round(uncertaintyAfterCalibration, 4),
      droneScanAfter: recon.uncertainty?.after ?? 0,
      reductionPercent: overallReductionPercent,
      droneScanReductionPercent: recon.uncertainty?.reductionPercent ?? 0,
      calibrationReductionPercent: feedbackCurrent.calibration?.uncertaintyReductionPercent ?? 0,
      predictedCalibrationReductionPercent:
        feedbackPredicted.calibration?.uncertaintyReductionPercent ?? 0,
      scannedCells: recon.uncertainty?.scannedCells ?? 0,
      observations: observations.length,
      highBefore: rawUncertainty.highCells,
      highAfter: calibratedUncertainty.highCells,
    },
    modelFeedback: {
      source: 'SIMULATED_THERMAL_RECON',
      appliedObservations: observations.length,
      current: feedbackCurrent.calibration,
      predicted: feedbackPredicted.calibration,
      calibratedUncertainty,
      calibratedPredictedUncertainty,
    },
    summary: {
      ...recon.summary,
      trappedSquads,
      warnedSquads,
      uncertaintyReductionPercent: overallReductionPercent,
      droneScans: observations.length,
    },
  };

  const stepB = {
    label: 'B · SIMULATED RECON + FEEDBACK HEURISTIC',
    intelligence: 'deterministic heuristic over uncertainty * simulated ember score (not MARL/RL)',
    policy: 'deterministic_linear_value_heuristic',
    isReinforcementLearning: false,
    dataProvenance: 'SIMULATION',
    drones: recon.drones.length,
    scans: observations.length,
    scannedCells: recon.uncertainty?.scannedCells ?? 0,
    droneScanReductionPercent: recon.uncertainty?.reductionPercent ?? 0,
    calibrationReductionPercent: feedbackCurrent.calibration?.uncertaintyReductionPercent ?? 0,
    predictedCalibrationReductionPercent:
      feedbackPredicted.calibration?.uncertaintyReductionPercent ?? 0,
    uncertaintyBefore: round(rawUncertainty.mean, 4),
    uncertaintyAfter: round(uncertaintyAfterCalibration, 4),
    uncertaintyReductionPercent: overallReductionPercent,
    observations: observations.length,
    trappedSquads,
    warnedSquads,
    source: 'SIMULATED_THERMAL_RECON',
  };

  const stepC = {
    label: 'C · OPTIMIZE (LOCAL HEURISTIC)',
    algorithm: plan.ai?.algorithm || 'weighted_sum_genetic_heuristic',
    algorithmLabel: plan.ai?.algorithmLabel || 'Weighted-sum genetic heuristic (local scenario; not NSGA-II)',
    dataProvenance: 'SIMULATION',
    generations: plan.ai?.generations ?? 0,
    bestLoss: plan.ai?.bestLoss ?? 0,
    convergence: plan.ai?.convergence || [],
    series: plan.ai?.series || [],
    firelineCells: plan.fireline.length,
    barrierAnchoredCells: plan.barrierAnchoredCells,
    manualCutCells: plan.manualCutCells,
    containmentPercent: plan.containmentPercent,
    lcesCompliant: plan.lcesCompliant,
    constraints: plan.constraints || null,
    squads: plan.squads.length,
    tankers: plan.tankers.length,
    escapeRoutesVerified: plan.squads.every(
      (squad) => Array.isArray(squad.escapeRoute) && squad.escapeRoute.length > 0,
    ),
    thermalFeedbackConsumed: Boolean(plan.ai?.thermalCalibration),
    calibratedPredictionsConsumed: false,
    safetyCertified: false,
  };

  // -------------------------------------------------------------------------
  // STEP D — Offline edge sync packet (Airplane Mode)
  // -------------------------------------------------------------------------
  const offlineState = buildOfflineStatePacket({
    plan,
    agents,
    generatedAt: generatedIso,
    context: {
      runId,
      fireOrigin,
      windDeg,
      windSpeed,
      minutes,
      horizonMinutes,
      fogMode,
      dataMode,
      modelSource: calibratedCurrent.heatmap.source,
      inferenceMs: calibratedCurrent.heatmap.inferenceMs,
      uncertaintyMean: uncertaintyAfterCalibration,
      uncertaintyReductionPercent: overallReductionPercent,
    },
  });
  const offlineBytes = estimateOfflineStateBytes(offlineState);

  if (persistOffline) {
    void cacheOfflineState(offlineState).catch(() => {});
  }

  const stepD = {
    label: 'D · OFFLINE SYNC',
    schema: offlineState.schema,
    squadPackets: offlineState.squads.length,
    alerts: offlineState.alerts.length,
    packetBytes: offlineBytes,
    airplaneModeReady: true,
    cacheName: 'vr-offline-state-v1',
  };

  const durationMs = round(nowMs() - tickStarted, 2);

  return {
    schema: 'vr-edge-closed-loop-tick-v1',
    generatedAt: generatedIso,
    simulated: true,
    dataProvenance: 'SIMULATION',
    mode: dataMode === 'real' ? 'MODE_A' : 'MODE_B',
    localEngine: 'simplified_local_twin_fallback',
    canonicalEngine: 'backend/fire_simulator.py',
    modelStatus: 'DEMO_MODEL',
    validatedOnNilgiris: false,
    calibrationStatus: 'NOT_CALIBRATED',
    inputs: {
      fireOrigin: { ...fireOrigin },
      windDeg,
      windSpeed,
      minutes,
      horizonMinutes,
      fogMode,
      squadCount,
      tankerCount,
      runId,
      dataMode,
      minutesAhead,
    },
    // Step A raw + recalibrated outputs
    currentSim: calibratedCurrent,
    predictedSim: calibratedPredicted,
    fireNowSim: calibratedCurrent,
    firePlus30Sim: calibratedPlus30,
    firePlus30Minutes: 30,
    firePlus30AtMinutes: plus30Minutes,
    rawCurrentSim: rawCurrent,
    rawPredictedSim: rawPredicted,
    hazardArrivalGrid,
    // Step C + B final
    plan,
    agents,
    // Step D
    offlineState,
    steps: { a: stepA, b: stepB, c: stepC, d: stepD },
    stepA,
    stepB,
    stepC,
    stepD,
    metrics: {
      inferenceMs: calibratedCurrent.heatmap.inferenceMs,
      modelConfidence: null,
      confidenceLabel: 'NOT_CALIBRATED',
      modelStatus: 'DEMO_MODEL',
      validatedOnNilgiris: false,
      dataProvenance: 'SIMULATION',
      modelSource: calibratedCurrent.heatmap.source,
      uncertaintyBefore: round(rawUncertainty.mean, 4),
      uncertaintyAfter: round(uncertaintyAfterCalibration, 4),
      uncertaintyReductionPercent: overallReductionPercent,
      droneInfoGain: agents.summary?.avgInfoGain ?? 0,
      optimizerBestLoss: plan.ai?.bestLoss ?? 0,
      firelineCells: plan.fireline.length,
      containmentPercent: plan.containmentPercent,
      lcesCompliant: plan.lcesCompliant,
      offlinePacketBytes: offlineBytes,
      tickDurationMs: durationMs,
    },
    durationMs,
  };
}

export default runClosedLoopTick;
