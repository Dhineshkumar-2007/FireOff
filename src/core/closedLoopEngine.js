/**
 * [CLOSED LOOP] VanRakshak Edge — Deterministic Closed-Loop Command Engine
 *
 * One tick executes four chained stages:
 *   Step A  PREDICT   — TF.js on-device MLP predicts burn/ember probabilities
 *                       for the 40x40 Mudumalai-04 twin and grows an uncertainty map
 *                       in dense fog / smoke sectors.
 *   Step B  RECON     — 3 MARL thermal drones seek highest
 *                       uncertainty * emberSpotProbability, collapse scanned
 *                       uncertainty to 0, and feed thermal observations back
 *                       into the model to recalibrate predicted perimeters.
 *   Step C  OPTIMIZE  — NSGA-II consumes the calibrated predictions, with LCES
 *                       constraints (no traps or slope > 22°), natural barrier
 *                       firelines, road-node tanker placement, collision-free
 *                       squad sectors and time-aware A* escape routes.
 *   Step D  SYNC      — Each squad mission is packed into a compact Airplane
 *                       Mode state packet and cached in origin Cache Storage
 *                       (vite-plugin-pwa Workbox scope) + localStorage.
 *
 * Fully local and deterministic. All digital-twin outputs are SIMULATED.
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
 * @param {number} [options.squadCount]
 * @param {number} [options.tankerCount]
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
  squadCount = 3,
  tankerCount = 2,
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

  // -------------------------------------------------------------------------
  // STEP A — Neural prediction + uncertainty in fog/smoke sectors
  // -------------------------------------------------------------------------
  const rawCurrent = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, minutes, { fogMode });
  const rawPredicted = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, horizonMinutes, { fogMode });
  const rawUncertainty = summarizeUncertainty(rawCurrent.heatmap.uncertainty);
  const rawPredictedUncertainty = summarizeUncertainty(rawPredicted.heatmap.uncertainty);

  const stepA = {
    label: 'A · PREDICT',
    simulated: true,
    source: rawCurrent.heatmap.source,
    confidence: rawCurrent.heatmap.confidence,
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
  // STEP B — MARL thermal recon (information-seeking) + feedback assimilation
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

  // Recalibrated digital twins: physics envelope re-shaped around thermal
  // ground truth so the optimizer plans against the updated perimeter.
  const calibratedCurrent = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, minutes, {
    fogMode,
    precomputedHeatmap: feedbackCurrent,
  });
  const calibratedPredicted = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, horizonMinutes, {
    fogMode,
    precomputedHeatmap: feedbackPredicted,
  });

  // Glance timeline: fire "now" vs fire in 30 minutes. Both are calibrated
  // with the same thermal observations so the two perimeters are comparable.
  const plus30Minutes = minutes + 30;
  const rawPlus30 = simulateFireAI(baseGrid, fireOrigin, windDeg, windSpeed, plus30Minutes, {
    fogMode,
  });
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
      fogMode,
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
  // STEP C — NSGA-II optimizer consuming calibrated predictions + constraints
  // -------------------------------------------------------------------------
  const optimizedPlan = runAiOptimizer(
    calibratedPredicted.grid,
    calibratedPredicted.heatmap,
    squadCount,
    tankerCount,
    {
      fireOrigin,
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
    label: 'B · RECON + FEEDBACK',
    intelligence: 'MARL info-gain policy over uncertainty * emberSpotProbability',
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
    label: 'C · OPTIMIZE',
    algorithm: plan.ai?.algorithm || 'NSGA-II',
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
    calibratedPredictionsConsumed: true,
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
    simulated: dataMode !== 'real',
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
      modelConfidence: calibratedCurrent.heatmap.confidence,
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
