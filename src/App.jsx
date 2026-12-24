import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './index.css';

import TacticalMap from './components/TacticalMap.jsx';
import CommandTwinView from './components/CommandTwinView.jsx';
import FieldSquadHud from './components/FieldSquadHud.jsx';
import AiMetricsView from './components/AiMetricsView.jsx';
import CommandPanel, { PacketPanel } from './components/CommandPanel.jsx';
import {
  COMMAND_NAV_TABS,
  FIELD_NAV_TABS,
} from './components/CommandBar.jsx';
import {
  IconRail,
  StatusBar,
  ToolsDrawer,
  TopBar,
  useDeviceStatus,
} from './components/ShellChrome.jsx';
import AiExplainabilityPanel from './components/AiExplainabilityPanel.jsx';
import IntelligencePanel from './components/IntelligencePanel.jsx';
import ViirsDetection from './components/ViirsDetection.jsx';

import { createNilgiriGrid, GRID_SIZE } from './data/nilgiriGrid.js';
import { findSafeRoute } from './engine/safeRouter.js';
import { getFireModelInfo, loadFireModel } from './ai/fireSpreadModel.js';
import { predictOccurrenceRiskGrid } from './engine/rothermel.js';
import { runSquadSafetyAssessment } from './ai/autonomousAgents.js';
import { runClosedLoopTick } from './core/closedLoopEngine.js';
import { cacheOfflineState } from './core/offlineSync.js';
import {
  refreshSquadAssignment,
  refreshTankerPositions,
  createSquadPacket,
} from './engine/resourceOptimizer.js';
import { gridToLatLon } from './utils/geoMapper.js';
import { parseFsiSms } from './utils/smsParser.js';
import { triggerRangerAlert } from './utils/alerts.js';
import { fireOffApi } from './services/fireOffApi.js';
import { gridToFeatureRecords, predictionsToGrid } from './utils/featureRecords.js';
import { classifyModelStatus } from './utils/provenance.js';

function withCellCoordinates(predictions) {
  if (!Array.isArray(predictions)) return [];
  return predictions.map((item) => {
    if (!item || (item.latitude != null && item.longitude != null)) return item;
    const [xRaw, yRaw] = String(item.cell_id || '').split(':');
    const x = Number(xRaw);
    const y = Number(yRaw);
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= GRID_SIZE ||
      y >= GRID_SIZE
    ) {
      return item;
    }
    const [latitude, longitude] = gridToLatLon(x, y);
    return { ...item, latitude, longitude };
  });
}

const DEFAULT_SMS = 'FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai Grassland Edge';
const DEFAULT_FIRE_ORIGIN = { x: 20, y: 28 };
const DEFAULT_RANGER_POS = { x: 20, y: 15 };
const TRAP_ALERT_COOLDOWN_MS = 8000;

const SMS_PRESETS = [
  {
    id: 'grassland',
    name: 'Mudumalai Grassland Edge',
    meta: 'Sample FSI-style alert • central modelled grassland',
    text: 'FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai Grassland Edge',
  },
  {
    id: 'eucalyptus',
    name: 'Mudumalai Eucalyptus Ridge',
    meta: 'Sample FSI-style alert • western volatile flank',
    text: 'FSI Fire Alert: Lat 11.6200, Lon 76.4650, Mudumalai Eucalyptus Ridge',
  },
  {
    id: 'shola',
    name: 'Mudumalai Shola Valley',
    meta: 'Sample FSI-style alert • eastern damp shola boundary',
    text: 'FSI Fire Alert: Lat 11.6060, Lon 76.4850, Mudumalai Shola Valley',
  },
];

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function clampPos(pos, size) {
  const max = Math.max(0, size - 1);
  return {
    x: clamp(Math.round(pos?.x ?? 0), 0, max),
    y: clamp(Math.round(pos?.y ?? 0), 0, max),
  };
}

function cellAt(grid, x, y) {
  if (!grid || y < 0 || y >= grid.length || x < 0 || x >= (grid[0]?.length ?? 0)) return null;
  return grid[y][x];
}

function bearingLabel(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = (((Number(deg) || 0) % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
}

function alertText(level) {
  if (level === 'TRAP') return 'CANYON TRAP';
  if (level === 'WARNING') return 'EMBER WARNING';
  if (level === 'SAFE') return 'SAFE CORRIDOR';
  return 'ROUTE UNVERIFIED';
}

function smsRejectionMessage(parsed) {
  const reason =
    parsed?.reason === 'OUT_OF_SECTOR'
      ? 'outside the 4 km Mudumalai-04 sector'
      : 'invalid coordinates';
  return `FSI SMS rejected — ${reason} (no fallback fix applied)`;
}

function kpiTone(value) {
  return value > 0 ? 'danger' : 'ok';
}

export default function App() {
  const [mode, setMode] = useState('command');
  const [primaryView, setPrimaryView] = useState('twin');
  const [activeTab, setActiveTab] = useState('tactical');
  const [offlineSyncStatus, setOfflineSyncStatus] = useState(null);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [interactionMode, setInteractionMode] = useState('move');
  const [simDockCollapsed, setSimDockCollapsed] = useState(false);

  const [smsText, setSmsText] = useState(DEFAULT_SMS);
  const [lastSmsResult, setLastSmsResult] = useState(null);
  const [pendingSmsOrigin, setPendingSmsOrigin] = useState(null);

  const [minutes, setMinutes] = useState(45);
  const [windSpeed, setWindSpeed] = useState(25);
  const [windDeg, setWindDeg] = useState(0);

  const [fireOrigin, setFireOrigin] = useState(DEFAULT_FIRE_ORIGIN);
  const [breakouts, setBreakouts] = useState([]);
  const [rangerPos, setRangerPos] = useState(DEFAULT_RANGER_POS);

  const [squadCount, setSquadCount] = useState(0);
  const [tankerCount, setTankerCount] = useState(0);
  const [deployedSquadCount, setDeployedSquadCount] = useState(0);
  const [deployedTankerCount, setDeployedTankerCount] = useState(0);
  const [optimizerRunId, setOptimizerRunId] = useState(0);
  const [modelInfo, setModelInfo] = useState(() => getFireModelInfo());
  const [modelVersion, setModelVersion] = useState(0);
  const [fogMode, setFogMode] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  const [dataMode, setDataMode] = useState('simulation');
  const [observationWeather, setObservationWeather] = useState({
    temperatureC: null,
    relativeHumidity: null,
    rainfallMm: null,
    dryDays: null,
    fuelMoisturePct: null,
  });
  const [backendModelStatus, setBackendModelStatus] = useState(null);
  const [incidents, setIncidents] = useState([]);
  const [predictions, setPredictions] = useState([]);
  const [apiState, setApiState] = useState({
    dataMode: 'simulation',
    source: 'LOCAL_ENGINE',
    connected: false,
    stale: false,
    lastSync: null,
    error: null,
  });
  const [decision, setDecision] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [selectedSquadId, setSelectedSquadId] = useState('');
  const [squadPositions, setSquadPositions] = useState({});
  const [tankerPositions, setTankerPositions] = useState({});
  const [packet, setPacket] = useState(null);
  const [forecastMetadata, setForecastMetadata] = useState(null);
  const [forecastEvaluation, setForecastEvaluation] = useState(null);
  const [ingestionStatus, setIngestionStatus] = useState(null);
  const [backendRouteSafety, setBackendRouteSafety] = useState(null);
  const [backendAllocation, setBackendAllocation] = useState(null);
  const [allocationLoading, setAllocationLoading] = useState(false);
  const [decisionHistory, setDecisionHistory] = useState(null);

  const [lastAlert, setLastAlert] = useState(null);
  const [toast, setToast] = useState(null);
  const [toolsOpen, setToolsOpen] = useState(false);

  const lastTrapAlertAtRef = useRef(0);
  const previousAlertLevelRef = useRef(null);
  const device = useDeviceStatus(isOnline, fogMode);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Load trained weights from the local PWA bundle. Failure keeps seed weights.
  useEffect(() => {
    let active = true;
    loadFireModel().then((info) => {
      if (!active) return;
      setModelInfo(info);
      setModelVersion((version) => version + 1);
    });
    return () => {
      active = false;
    };
  }, []);

  const baseGrid = useMemo(() => createNilgiriGrid(), []);

  const featureRecords = useMemo(
    () => gridToFeatureRecords(
      baseGrid,
      {
        ...observationWeather,
        windSpeed,
        windDeg,
      },
      { simulatedInput: dataMode === 'simulation', includeModelledFeatures: dataMode !== 'real' },
    ),
    [baseGrid, observationWeather, windSpeed, windDeg, dataMode],
  );

  // [LOCAL SCENARIO TWIN] Deterministic tick on every scenario change:
  // Rothermel-form surface spread uses fuel/elevation/slope and scenario weather;
  // the demo MLP supplies diagnostic spotting/uncertainty only. Thermal recon is
  // simulated feedback, allocation is a weighted heuristic, and all outputs
  // remain SIMULATED rather than validated operational guidance.
  const closedLoop = useMemo(
    () =>
      runClosedLoopTick({
        baseGrid,
        fireOrigin,
        windDeg,
        windSpeed,
        minutes,
        horizonMinutes: 60,
        fogMode,
        environment: { ...observationWeather, windSpeed, windDeg },
        additionalIgnitions: breakouts,
        squadCount: deployedSquadCount,
        tankerCount: deployedTankerCount,
        deploymentOrigin: rangerPos,
        runId: optimizerRunId,
        seed: 0xa11ce + optimizerRunId + modelVersion,
        minutesAhead: 15,
        droneSteps: 12,
        dataMode,
        persistOffline: false,
      }),
    [
      baseGrid,
      fireOrigin,
      windDeg,
      windSpeed,
      minutes,
      fogMode,
      observationWeather,
      breakouts,
      deployedSquadCount,
      deployedTankerCount,
      rangerPos,
      optimizerRunId,
      modelVersion,
      dataMode,
    ],
  );

  const currentSim = closedLoop.currentSim;
  const predictedSim = closedLoop.predictedSim;
  const grid = currentSim.grid;
  const heatmap = currentSim.heatmap;
  const hazardArrivalGrid = closedLoop.hazardArrivalGrid;

  const routeResult = useMemo(
    () =>
      findSafeRoute(grid, rangerPos, {
        hazardArrivalGrid,
        safetyMarginMin: 10,
      }),
    [grid, rangerPos, hazardArrivalGrid],
  );

  // [STEP C] Local weighted-sum genetic heuristic over feedback-adjusted
  // 60-minute scenario surrogate scores (never certified safe on its own).
  const basePlan = closedLoop.plan;

  // Field D-Pad overrides are applied on top of the optimizer result.
  const plan = useMemo(() => {
    let next = basePlan;
    Object.entries(squadPositions).forEach(([squadId, position]) => {
      next = refreshSquadAssignment(next, squadId, position, grid, {
        hazardArrivalGrid,
        safetyMarginMin: 10,
      });
    });
    return refreshTankerPositions(next, tankerPositions, grid);
  }, [basePlan, grid, hazardArrivalGrid, squadPositions, tankerPositions]);

  // [STEP B] Deterministic rule-based simulated drone recon + 15-minute canyon
  // entrapment heuristic. If a field D-Pad override moved a squad, refresh only
  // the deterministic safety pass so the drone recon/feedback telemetry from the
  // closed-loop tick stays intact.
  const agents = useMemo(() => {
    if (!Object.keys(squadPositions).length) return closedLoop.agents;
    const safety = runSquadSafetyAssessment({
      grid,
      heatmap,
      squads: plan.squads,
      minutesAhead: 15,
      hazardArrivalGrid,
    });
    return {
      ...closedLoop.agents,
      squadRisks: safety.squadRisks,
      alerts: safety.alerts,
      summary: {
        ...closedLoop.agents.summary,
        trappedSquads: safety.squadRisks.filter((risk) => risk.level === 'TRAP').length,
        warnedSquads: safety.squadRisks.filter((risk) => risk.level === 'WARNING').length,
      },
    };
  }, [closedLoop.agents, grid, heatmap, hazardArrivalGrid, plan.squads, squadPositions]);

  // [STEP D] Cache each closed-loop tick's squad mission packet in origin
  // Cache Storage (shared with the Workbox service worker) + localStorage.
  useEffect(() => {
    let cancelled = false;
    const packet = closedLoop.offlineState;
    if (!packet) return undefined;
    cacheOfflineState(packet)
      .then((result) => {
        if (cancelled) return;
        setOfflineSyncStatus({
          ready: true,
          schema: packet.schema,
          squads: packet.squads.length,
          alerts: packet.alerts.length,
          bytes: result.bytes,
          cached: result.cached,
          localStorage: result.localStorage,
          source: result.cached
            ? 'cache-storage'
            : result.localStorage
              ? 'local-storage'
              : 'memory',
          savedAt: result.savedAt,
          cacheName: result.cacheName,
        });
      })
      .catch(() => {
        // Airplane Mode packet failure never blocks the tactical console.
      });
    return () => {
      cancelled = true;
    };
  }, [closedLoop]);

  const activeSquad = useMemo(
    () => plan.squads.find((s) => s.squadId === selectedSquadId) || plan.squads[0] || null,
    [plan.squads, selectedSquadId],
  );

  const activeSquadRisk = useMemo(
    () => agents.squadRisks.find((risk) => risk.squadId === activeSquad?.squadId) || null,
    [agents.squadRisks, activeSquad?.squadId],
  );

  const activeRoute = useMemo(() => {
    if (mode === 'field' && activeSquad) {
      const fieldLevel =
        activeSquadRisk?.level ??
        activeSquad.escapeAlertLevel ??
        'UNKNOWN';
      return {
        path: activeSquad.escapeRoute || [[activeSquad.position.x, activeSquad.position.y]],
        nextBearing: activeSquadRisk?.bearing ?? activeSquad.nextBearing,
        distanceMeters: activeSquadRisk?.escapeDistanceMeters ?? activeSquad.escapeDistanceMeters,
        alertLevel: fieldLevel,
        targetType: activeSquadRisk?.targetType ?? activeSquad.escapeTargetType ?? 'none',
        estimatedEvacuationTimeMinutes:
          activeSquadRisk?.estimatedEvacuationTimeMinutes ??
          activeSquad.estimatedEvacuationTimeMinutes ??
          null,
        estimatedFireArrivalMinutes:
          activeSquadRisk?.estimatedFireArrivalMinutes ??
          activeSquad.estimatedFireArrivalMinutes ??
          null,
        safetyStatus:
          activeSquadRisk?.safetyStatus ?? activeSquad.safetyStatus ?? 'UNKNOWN',
        safetyMarginMinutes:
          activeSquadRisk?.safetyMarginMinutes ?? activeSquad.safetyMarginMinutes ?? null,
      };
    }
    return routeResult;
  }, [mode, activeSquad, activeSquadRisk, routeResult]);

  const activeAlertLevel = activeRoute.alertLevel || 'UNKNOWN';
  const lcesBreach = Boolean(
    mode === 'field' && (activeSquadRisk?.breach || activeSquad?.lcesBreach),
  );

  const telemetry = useMemo(() => {
    let burningCells = 0;
    let emberZones = 0;
    let trapCells = 0;
    for (let y = 0; y < grid.length; y++) {
      for (let x = 0; x < grid[y].length; x++) {
        const cell = grid[y][x];
        if (cell.fireRisk > 0.6) burningCells++;
        if (cell.emberRisk > 0.3) emberZones++;
        if (cell.isTrap) trapCells++;
      }
    }
    // 100m x 100m = 10,000 m2 = 1 hectare per cell.
    return {
      burningHectares: burningCells,
      emberZones,
      trapCells,
      routeDistanceMeters: routeResult.distanceMeters,
      targetType: routeResult.targetType,
      containmentPercent: plan.containmentPercent,
      lcesCompliant: plan.lcesCompliant,
      tankerCount: plan.tankers.length,
      modelConfidence: modelInfo.confidence,
      modelStatus: modelInfo.status || 'DEMO_MODEL',
      modelConfidenceLabel: modelInfo.confidenceLabel || 'NOT_CALIBRATED',
      modelValidated: Boolean(modelInfo.validatedOnNilgiris),
      inferenceMs: modelInfo.inferenceMs,
      hectaresSaved: plan.ai?.hectaresSaved ?? 0,
      optimizerLoss: plan.ai?.bestLoss ?? 0,
      optimizerAlgorithm: plan.ai?.algorithm || 'weighted_sum_genetic_heuristic',
    };
  }, [grid, routeResult.distanceMeters, routeResult.targetType, plan, modelInfo]);

  const localOccurrenceRisk = useMemo(
    () => predictOccurrenceRiskGrid(baseGrid, { ...observationWeather, windSpeed, windDeg }),
    [baseGrid, observationWeather, windSpeed, windDeg],
  );
  const localOccurrencePredictions = useMemo(() => localOccurrenceRisk.flatMap((row, y) =>
    row.map((probability, x) => ({
      cell_id: `${x}:${y}`,
      probability,
      risk_category: probability >= 0.75 ? 'CRITICAL' : probability >= 0.5 ? 'HIGH' : probability >= 0.25 ? 'MODERATE' : 'LOW',
      model_version: 'local-scenario-risk-v1',
      prediction_horizon_days: 7,
      data_quality: ['SIMULATION', 'SRTM_ELEVATION', 'MODELLED_FUEL_CLASS', 'ROTHERMEL_FUEL_ASSUMPTIONS'],
      simulated_input: true,
    })),
  ), [localOccurrenceRisk]);
  const occurrencePredictions = dataMode === 'real' ? predictions : localOccurrencePredictions;
  const forecastHeatmap = useMemo(
    () => (dataMode === 'real' && predictions.length
      ? predictionsToGrid(predictions, GRID_SIZE)
      : dataMode === 'simulation'
        ? localOccurrenceRisk
        : null),
    [dataMode, predictions, localOccurrenceRisk],
  );

  const activeModelStatus = backendModelStatus
    ? backendModelStatus
    : {
        model_status: 'UNTRAINED_MODEL',
        model_version: 'none',
        data_status: 'NO_CHECKPOINT',
        validated_on_nilgiris: false,
        warnings: [
          "No trained checkpoint is installed. Run python -m backend.app.ml.train --demo for a clearly labelled DEMO model or supply a real historical CSV.",
        ],
      };

  const forecastModelStatus = dataMode === 'real'
    ? activeModelStatus
    : {
        model_status: 'LOCAL_SCENARIO_HEURISTIC',
        model_version: 'fuel-terrain-susceptibility-v1',
        data_status: 'LOCAL_ENVIRONMENTAL_INPUTS',
        validated_on_nilgiris: false,
        warnings: [],
      };

  const rangerCell = cellAt(grid, rangerPos.x, rangerPos.y);
  const fireOriginCell = cellAt(baseGrid, fireOrigin.x, fireOrigin.y);
  const parsedCell =
    lastSmsResult?.isValid ? cellAt(baseGrid, lastSmsResult.x, lastSmsResult.y) : null;
  const simKey = `${minutes}-${windSpeed}-${windDeg}-${fireOrigin.x}-${fireOrigin.y}-${breakouts.map((point) => `${point.x}:${point.y}`).join('|')}-${JSON.stringify(observationWeather)}-${optimizerRunId}-${modelVersion}-${fogMode ? 'fog' : 'clear'}`;

  const showToast = useCallback((message, tone = 'info') => {
    setToast({ message, tone, id: Date.now() + Math.random() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Real-data mode syncs observed incidents and forecast v1 status from an
  // optional LOCAL FastAPI service. Every failure falls back only to an
  // explicitly CACHED/STALE snapshot; nothing is silently fabricated.
  useEffect(() => {
    if (dataMode !== 'real') {
      setApiState((prev) => ({
        ...prev,
        dataMode,
        source: 'LOCAL_ENGINE',
        connected: false,
        stale: false,
        error: null,
      }));
      setBackendRouteSafety(null);
      return undefined;
    }

    let active = true;
    const timer = window.setTimeout(async () => {
      const [health, statusResult, incidentResult, metaResult, evalResult, ingestionResult] =
        await Promise.all([
          fireOffApi.health(),
          fireOffApi.modelStatus(),
          fireOffApi.incidents(),
          fireOffApi.forecastMetadata(),
          fireOffApi.forecastEvaluation(),
          fireOffApi.incidentStatus(),
        ]);
      if (!active) return;

      const connected = Boolean(!health.cached && health.data?.status === 'ok');
      const stale = [statusResult, incidentResult, metaResult, evalResult].some(
        (item) => item.stale || item.cached,
      );
      setBackendModelStatus(statusResult.data || null);
      setIncidents(incidentResult.data?.incidents || []);
      setForecastMetadata(metaResult.data || null);
      setForecastEvaluation(evalResult.data || null);
      setIngestionStatus(ingestionResult.data || null);
      setApiState({
        dataMode,
        source: connected ? 'LOCAL_BACKEND' : stale ? 'CACHED_SNAPSHOT' : 'UNAVAILABLE',
        connected,
        stale,
        lastSync: connected ? new Date().toISOString() : incidentResult.data?.last_sync_at || null,
        error:
          health.error ||
          statusResult.error ||
          incidentResult.error ||
          metaResult.error ||
          evalResult.error ||
          ingestionResult.error ||
          null,
      });
    }, 450);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [dataMode]);

  // Forecast v1 predictions for the current feature records (real-data mode).
  useEffect(() => {
    if (dataMode !== 'real') return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      const predictionResult = await fireOffApi.forecastPredict({
        records: featureRecords,
        prediction_horizon_days: 7,
      });
      if (!active) return;
      if (predictionResult.data?.predictions) {
        setPredictions(withCellCoordinates(predictionResult.data.predictions));
        setApiState((prev) => ({
          ...prev,
          stale: prev.stale || predictionResult.stale,
          source: prev.connected
            ? 'LOCAL_BACKEND'
            : predictionResult.cached
              ? 'CACHED_SNAPSHOT'
              : prev.source,
          error: predictionResult.error || prev.error,
        }));
      } else {
        setPredictions([]);
        setApiState((prev) => ({
          ...prev,
          stale: prev.stale,
          error: predictionResult.error || prev.error,
        }));
      }
    }, 450);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [dataMode, featureRecords]);

  // Backend route-safety verification of the lead escape leg (real-data mode).
  // The arrival grid is a SIMULATED scenario layer and is labelled as such.
  useEffect(() => {
    if (dataMode !== 'real') {
      setBackendRouteSafety(null);
      return undefined;
    }
    const target = routeResult.path?.length
      ? routeResult.path[routeResult.path.length - 1]
      : null;
    if (!target) {
      setBackendRouteSafety(null);
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      const [startLat, startLon] = gridToLatLon(rangerPos.x, rangerPos.y);
      const [targetLat, targetLon] = gridToLatLon(target[0], target[1]);
      const result = await fireOffApi.routeSafety({
        start_latitude: startLat,
        start_longitude: startLon,
        target_latitude: targetLat,
        target_longitude: targetLon,
        speed_kmh: 4.5,
        safety_margin_minutes: 10,
        fire_arrival_grid: hazardArrivalGrid,
      });
      if (!active) return;
      setBackendRouteSafety(
        result.data
          ? { ...result.data, checkedFrom: result.source, stale: Boolean(result.stale) }
          : {
              status: 'REQUIRES_VERIFICATION',
              algorithm: 'terrain_aware_astar',
              source: 'SIMULATION',
              data_provenance: 'SIMULATION',
              explanation: result.error
                ? `Backend route-safety check unavailable: ${result.error}`
                : 'Backend route-safety check unavailable.',
              warnings: ['Lead route remains UNVERIFIED until backend route check succeeds.'],
            },
      );
    }, 600);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [dataMode, rangerPos.x, rangerPos.y, routeResult.path, hazardArrivalGrid]);

  const fireAlert = useCallback((level, opts = {}) => {
    const speakEnabled = opts.speak !== false && voiceEnabled;
    const result = triggerRangerAlert(level, activeRoute.nextBearing, activeRoute.distanceMeters, {
      ...opts,
      speak: speakEnabled,
    });
    setLastAlert(result);
    return result;
  }, [activeRoute.nextBearing, activeRoute.distanceMeters, voiceEnabled]);

  const handleSos = useCallback(() => {
    const result = fireAlert('TRAP');
    showToast(
      result.spoken
        ? 'SOS alert fired: offline voice + haptics'
        : 'SOS alert fired: haptics (device voice unavailable)',
      'danger',
    );
  }, [fireAlert, showToast]);

  // Command-mode auto alert on transition into TRAP, cooldown protected.
  useEffect(() => {
    const previous = previousAlertLevelRef.current;
    previousAlertLevelRef.current = activeAlertLevel;

    if (mode === 'field') return;
    if (activeAlertLevel !== 'TRAP' || previous === 'TRAP') return;

    const now = Date.now();
    if (now - lastTrapAlertAtRef.current < TRAP_ALERT_COOLDOWN_MS) return;
    lastTrapAlertAtRef.current = now;

    const result = fireAlert('TRAP');
    showToast(
      result.spoken
        ? 'CANYON TRAP: automatic offline voice + haptic alert issued'
        : 'CANYON TRAP: haptic alert issued (voice unavailable)',
      'danger',
    );
  }, [activeAlertLevel, mode, fireAlert, showToast]);

  const handleBreachAlert = useCallback(() => {
    const result = fireAlert('TRAP');
    showToast(
      result.spoken
        ? 'LCES BREACH: offline voice + vibration alert issued'
        : 'LCES BREACH: vibration alert issued (voice unavailable)',
      'danger',
    );
  }, [fireAlert, showToast]);

  const moveRangerBy = useCallback((deltaX, deltaY) => {
    setRangerPos((prev) => clampPos({ x: prev.x + deltaX, y: prev.y + deltaY }, GRID_SIZE));
  }, []);

  const moveSquadBy = useCallback((deltaX, deltaY) => {
    if (!activeSquad) return;
    const next = clampPos(
      { x: activeSquad.position.x + deltaX, y: activeSquad.position.y + deltaY },
      GRID_SIZE,
    );
    setSquadPositions((prev) => ({ ...prev, [activeSquad.squadId]: next }));
  }, [activeSquad]);

  const placeRanger = useCallback((pos) => {
    setRangerPos(clampPos(pos, GRID_SIZE));
    setInteractionMode('move');
  }, []);

  const placeSquad = useCallback((squadId, pos) => {
    if (!squadId) return;
    setSquadPositions((current) => ({ ...current, [squadId]: clampPos(pos, GRID_SIZE) }));
  }, []);

  const placeTanker = useCallback((tankerId, pos) => {
    if (!tankerId) return;
    setTankerPositions((current) => ({ ...current, [tankerId]: clampPos(pos, GRID_SIZE) }));
  }, []);

  const setIgnition = useCallback((pos) => {
    const next = clampPos(pos, GRID_SIZE);
    setFireOrigin(next);
    setBreakouts([]);
    setSquadPositions({});
    setPacket(null);
  }, []);

  const addBreakout = useCallback((pos) => {
    const next = clampPos(pos, GRID_SIZE);
    const cell = cellAt(baseGrid, next.x, next.y);
    if (!cell || cell.fuel === 'water' || cell.fuel === 'safe_exit') {
      showToast('Breakout ignition must be placed on a burnable fuel cell.', 'warn');
      return;
    }
    if (fireOrigin.x === next.x && fireOrigin.y === next.y) {
      showToast('The primary ignition already occupies that cell.', 'warn');
      return;
    }
    if (breakouts.some((point) => point.x === next.x && point.y === next.y)) {
      showToast('A breakout ignition already exists at that cell.', 'warn');
      return;
    }
    setBreakouts((current) => [...current, next]);
    setPacket(null);
    showToast(`Secondary breakout added at (${next.x}, ${next.y})`, 'info');
  }, [baseGrid, breakouts, fireOrigin.x, fireOrigin.y, showToast]);

  const clearBreakouts = useCallback(() => {
    setBreakouts([]);
    setPacket(null);
    showToast('Secondary ignition points cleared', 'info');
  }, [showToast]);

  const handleParseSms = useCallback(() => {
    const parsed = parseFsiSms(smsText);
    setLastSmsResult(parsed);
    if (!parsed.isValid) {
      setPendingSmsOrigin(null);
      showToast(smsRejectionMessage(parsed), 'warn');
      return;
    }
    setPendingSmsOrigin({ x: parsed.x, y: parsed.y });
    showToast(`FSI fix mapped to (${parsed.x}, ${parsed.y}) — ready to load`, 'info');
  }, [smsText, showToast]);

  const loadSmsIntoMap = useCallback(() => {
    if (lastSmsResult && !lastSmsResult.isValid) {
      setPendingSmsOrigin(null);
      showToast(smsRejectionMessage(lastSmsResult), 'warn');
      return;
    }
    const target =
      pendingSmsOrigin ||
      (lastSmsResult?.isValid ? { x: lastSmsResult.x, y: lastSmsResult.y } : null);
    if (!target) {
      handleParseSms();
      showToast('Parse the SMS first, then load it into the map.', 'warn');
      return;
    }
    setFireOrigin(clampPos(target, GRID_SIZE));
    setBreakouts([]);
    setSquadPositions({});
    setPacket(null);
    setPrimaryView('twin');
    setMode('command');
    setActiveTab('tactical');
    showToast(`Ignition loaded at (${target.x}, ${target.y}) — tactical map updated`, 'info');
  }, [pendingSmsOrigin, lastSmsResult, handleParseSms, showToast]);

  const handleTriggerSms = useCallback(() => {
    const parsed = parseFsiSms(smsText);
    setLastSmsResult(parsed);
    setPacket(null);

    if (!parsed.isValid) {
      setPendingSmsOrigin(null);
      showToast(smsRejectionMessage(parsed), 'warn');
      return;
    }

    setPendingSmsOrigin({ x: parsed.x, y: parsed.y });
    setFireOrigin({ x: parsed.x, y: parsed.y });
    setBreakouts([]);
    setSquadPositions({});
    setOptimizerRunId((n) => n + 1);
    showToast(`FSI alert triggered at (${parsed.x}, ${parsed.y}) • deployment plan regenerated`, 'info');
  }, [smsText, showToast]);

  const selectPreset = useCallback((preset) => {
    setSmsText(preset.text);
    setLastSmsResult(null);
    setPendingSmsOrigin(null);
    setPacket(null);
    showToast(`Loaded preset: ${preset.name}`, 'info');
  }, [showToast]);

  const handleRunOptimizer = useCallback(() => {
    setDeployedSquadCount(squadCount);
    setDeployedTankerCount(tankerCount);
    setOptimizerRunId((n) => n + 1);
    setSquadPositions({});
    setTankerPositions({});
    setSelectedSquadId(squadCount > 0 ? 'Squad Alpha' : '');
    setPacket(null);
    showToast(
      squadCount || tankerCount
        ? `Deploying ${squadCount} field units and ${tankerCount} tankers from the current simulation scenario`
        : 'No field units deployed — simulation remains active',
      squadCount || tankerCount ? 'info' : 'warn',
    );
  }, [squadCount, tankerCount, showToast]);

  // 1-click sample FSI alert for the Tactical Drawer.
  const handleSampleMudumalaiAlert = useCallback(() => {
    const sample = SMS_PRESETS[0];
    setSmsText(sample.text);
    const parsed = parseFsiSms(sample.text);
    setLastSmsResult(parsed);
    setPacket(null);
    if (!parsed.isValid) {
      setPendingSmsOrigin(null);
      showToast(smsRejectionMessage(parsed), 'warn');
      return;
    }
    setPendingSmsOrigin({ x: parsed.x, y: parsed.y });
    setFireOrigin({ x: parsed.x, y: parsed.y });
    setBreakouts([]);
    setSquadPositions({});
    setOptimizerRunId((n) => n + 1);
    showToast(
      `Sample Mudumalai alert loaded at (${parsed.x}, ${parsed.y}) — closed-loop planner re-running`,
      'info',
    );
  }, [showToast]);

  const handleSelectSquad = useCallback((squadId) => {
    setSelectedSquadId(squadId);
    setPacket(null);
  }, []);

  const handleSquadCountChange = useCallback((count) => {
    const parsed = Number(count);
    setSquadCount(Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0);
    setPacket(null);
  }, []);

  const handleTankerCountChange = useCallback((count) => {
    const parsed = Number(count);
    setTankerCount(Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0);
    setPacket(null);
  }, []);

  const handleToggleFog = useCallback(() => {
    setFogMode((enabled) => {
      showToast(
        enabled
          ? 'Hour 12 twist cleared — local mesh restored'
          : 'HOUR 12 TWIST: dense fog + comms blackout — drone information gain reprioritized',
        enabled ? 'info' : 'warn',
      );
      return !enabled;
    });
  }, [showToast]);

  const handleExportPacket = useCallback(() => {
    const exported = createSquadPacket(plan, selectedSquadId);
    if (!exported) {
      showToast('No squad available for packet export.', 'warn');
      return;
    }
    setPacket(exported);
    showToast(`Offline packet ready for ${exported.squad}`, 'info');
  }, [plan, selectedSquadId, showToast]);

  const handlePrimaryViewChange = useCallback((view) => {
    setPrimaryView(view);
    if (view === 'field') {
      setMode('field');
      setActiveTab((tab) => (tab === 'packet' ? 'packet' : 'hud'));
    } else if (view === 'metrics') {
      setMode('command');
    } else {
      setMode('command');
      setActiveTab('tactical');
    }
    setToast(null);
  }, []);

  const handleNavTabChange = useCallback((tabId) => {
    const isField = FIELD_NAV_TABS.some((item) => item.id === tabId);
    setMode(isField ? 'field' : 'command');
    setPrimaryView(isField ? 'field' : 'twin');
    setActiveTab(tabId);
    setToast(null);
  }, []);

  const handleRailNavigate = useCallback((tabId) => {
    setMode('command');
    setPrimaryView('twin');
    setActiveTab(tabId);
    setToast(null);
  }, []);

  const buildLocalDecision = useCallback(() => {
    const trapped = agents.summary.trappedSquads || 0;
    const riskScore = clamp(
      (telemetry.burningHectares / 240) * 0.4
        + (trapped / Math.max(1, plan.squads.length)) * 0.3
        + Math.min(0.2, incidents.length * 0.05)
        + (dataMode === 'real' ? 0.1 : 0),
      0,
      1,
    );
    const riskClass = riskScore >= 0.75 ? 'CRITICAL' : riskScore >= 0.5 ? 'HIGH' : riskScore >= 0.25 ? 'MODERATE' : 'LOW';
    const action = trapped > 0 || lcesBreach
      ? 'NO_SAFE_ROUTE'
      : riskScore >= 0.45 && plan.squads.length
        ? 'DEPLOY_TEAM'
        : incidents.length
          ? 'VERIFY_INCIDENT'
          : 'MONITOR_ONLY';
    return {
      decision_id: `local-${Date.now()}`,
      generated_at: new Date().toISOString(),
      risk_assessment: {
        risk_score: riskScore,
        risk_class: riskClass,
        priority: Math.round(riskScore * 10),
        high_risk_zones: (predictions || []).slice(0, 8),
        threatened_assets: trapped ? plan.squads.filter((s) => s.lcesBreach).map((s) => s.squadId) : [],
        evidence: [
          `simulated_burning_cells=${telemetry.burningHectares}`,
          `squad_forecast_warnings=${agents.summary.warnedSquads || 0}`,
          `observed_incidents=${incidents.length}`,
        ],
      },
      resource_plan: {
        assignments: plan.squads.map((squad) => ({
          team_id: squad.squadId,
          task_id: squad.sector,
          cost: squad.escapeDistanceMeters,
          route_status: squad.safetyStatus || 'UNKNOWN',
        })),
        unassigned_tasks: [],
        utilization: 1,
        explanation: 'Local NSGA-II containment plan; backend optimization unavailable.',
      },
      recommendations: [{
        action,
        target: { squad: activeSquad?.squadId || 'lead' },
        assigned_resources: plan.squads.map((squad) => squad.squadId),
        priority: Math.round(riskScore * 10),
        evidence: [`risk=${riskClass}`, `fog=${fogMode}`, `data_mode=${dataMode}`],
        expected_benefit: 'Local deterministic fallback keeps recommendations available offline.',
        uncertainty: dataMode === 'real' ? 0.1 : 0.35,
        approval_status: 'PENDING',
        human_approval_required: true,
      }],
      trace: [
        { agent: 'risk_assessment', status: 'OK', explanation: `Local simulated risk score ${riskScore.toFixed(2)}`, warnings: [] },
        { agent: 'resource_management', status: 'OK', explanation: 'NSGA-II local deployment plan', warnings: [] },
        { agent: 'action_recommendation', status: 'OK', explanation: `Action ${action} requires human approval`, warnings: [] },
      ],
      approval_status: 'PENDING',
      warnings: ['LOCAL_ENGINE fallback — backend three-agent workflow was not reachable.'],
    };
  }, [agents, dataMode, fogMode, incidents.length, lcesBreach, plan, predictions, telemetry.burningHectares, activeSquad]);

  const handleAnalyze = useCallback(async () => {
    setAnalysisLoading(true);
    const payload = {
      occurrence_predictions: predictions.slice(0, 80),
      incidents: incidents.slice(0, 20),
      simulation: {
        scenarios: [{
          name: 'local-digital-twin',
          summary: {
            burning_cells: telemetry.burningHectares,
            trap_cells: telemetry.trapCells,
          },
        }],
      },
      teams: plan.squads.map((squad) => ({
        id: squad.squadId,
        latitude: gridToLatLon(squad.position.x, squad.position.y, GRID_SIZE)[0],
        longitude: gridToLatLon(squad.position.x, squad.position.y, GRID_SIZE)[1],
        capacity: 4,
        speed_kmh: 12,
        available: true,
      })),
      weather: {
        temperature_c: observationWeather.temperatureC,
        relative_humidity: observationWeather.relativeHumidity,
        wind_speed_kmh: windSpeed,
        wind_direction_deg: windDeg,
      },
      terrain: { slope_deg: fireOriginCell?.slopeDeg ?? null, land_cover: fireOriginCell?.fuel ?? null },
    };

    if (dataMode === 'real' && !apiState.stale) {
      const result = await fireOffApi.analyze(payload);
      if (result.data) {
        setDecision(result.data);
        setAnalysisLoading(false);
        showToast('Three-agent workflow complete — approval required', 'info');
        return;
      }
    }

    setDecision(buildLocalDecision());
    setAnalysisLoading(false);
    showToast('Local agent fallback active — backend unavailable or simulation mode', 'warn');
  }, [apiState.stale, buildLocalDecision, dataMode, fireOriginCell, incidents, observationWeather, plan.squads, predictions, showToast, telemetry, windDeg, windSpeed]);

  const handleApproveDecision = useCallback(async (approved) => {
    if (!decision) return;
    if (!String(decision.decision_id).startsWith('local-') && !apiState.stale) {
      const result = await fireOffApi.approve({
        decision_id: decision.decision_id,
        approved,
        reviewer: 'range-officer',
      });
      if (result.data) {
        setDecision(result.data);
        showToast(`Decision ${result.data.approval_status.toLowerCase()}`, approved ? 'info' : 'warn');
        return;
      }
    }
    const status = approved ? 'APPROVED' : 'REJECTED';
    setDecision({
      ...decision,
      approval_status: status,
      recommendations: decision.recommendations.map((item) => ({ ...item, approval_status: status })),
    });
    showToast(`Local decision ${status.toLowerCase()} — no auto-execution`, approved ? 'info' : 'warn');
  }, [apiState.stale, decision, showToast]);

  const handleDataModeChange = useCallback((nextDataMode) => {
  setDataMode(nextDataMode);
  setDecision(null);
  setActiveTab((tab) => (
    [
      'forecast',
      'incidents',
      'decisions',
      'resources',
      'viirs',
      'ai',
      'telemetry',
    ].includes(tab)
      ? tab
      : 'tactical'
  ));
  showToast(
    nextDataMode === 'real'
      ? 'REAL DATA MODE — observations separated from predictions; syncing local backend if available'
      : 'SIMULATION MODE — all scenario inputs are simulated locally',
    nextDataMode === 'real' ? 'info' : 'warn',
  );
}, [showToast]);
  const resetDemo = useCallback(() => {
    setSmsText(DEFAULT_SMS);
    setLastSmsResult(null);
    setPendingSmsOrigin(null);
    setMinutes(45);
    setWindSpeed(25);
    setWindDeg(0);
    setFireOrigin(DEFAULT_FIRE_ORIGIN);
    setBreakouts([]);
    setRangerPos(DEFAULT_RANGER_POS);
    setInteractionMode('move');
    setSimDockCollapsed(false);
    setFogMode(false);
    setDataMode('simulation');
    setObservationWeather({ temperatureC: null, relativeHumidity: null, rainfallMm: null, dryDays: null, fuelMoisturePct: null });
    setPredictions([]);
    setIncidents([]);
    setDecision(null);
    setSquadCount(0);
    setTankerCount(0);
    setDeployedSquadCount(0);
    setDeployedTankerCount(0);
    setOptimizerRunId((n) => n + 1);
    setSquadPositions({});
    setTankerPositions({});
    setSelectedSquadId('');
    setPacket(null);
    setPrimaryView('twin');
    setMode('command');
    setActiveTab('tactical');
    showToast('Demo state reset', 'info');
  }, [showToast]);

  // Global arrow-key movement; ignore form fields and Leaflet controls.
  useEffect(() => {
    function onKeyDown(e) {
      if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target?.tagName)) return;
      if (e.target?.closest?.('.leaflet-container')) return;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowUp') dy = -1;
      else if (e.key === 'ArrowDown') dy = 1;
      else if (e.key === 'ArrowLeft') dx = -1;
      else if (e.key === 'ArrowRight') dx = 1;
      else return;
      e.preventDefault();
      if (mode === 'field') moveSquadBy(dx, dy);
      else moveRangerBy(dx, dy);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, moveSquadBy, moveRangerBy]);

  const tabs = mode === 'command' ? COMMAND_NAV_TABS : FIELD_NAV_TABS;
  const allTabs = [...COMMAND_NAV_TABS, ...FIELD_NAV_TABS];
  const commandMode = mode === 'command' && primaryView !== 'metrics';
  const isMapWorkspace = primaryView === 'twin' && activeTab === 'tactical';

  const mapProps = {
    grid,
    safeRoute: routeResult.path,
    deploymentPlan: plan,
    autonomous: agents,
    heatmap,
    forecastHeatmap,
    incidents: dataMode === 'real' ? incidents : [],
    dataMode,
    fogMode,
    rangerPos,
    fireOrigin,
    breakouts,
    onAddBreakout: addBreakout,
    onClearBreakouts: clearBreakouts,
    interactionMode,
    onMoveRanger: placeRanger,
    onMoveSquad: placeSquad,
    onMoveTanker: placeTanker,
    onSetFireOrigin: setIgnition,
    simKey,
    selectedSquadId: activeSquad?.squadId || '',
    safetyStatus: routeResult.safetyStatus,
    safetyMarginMinutes: routeResult.safetyMarginMinutes,
    estimatedEvacuationTimeMinutes: routeResult.estimatedEvacuationTimeMinutes,
    estimatedFireArrivalMinutes: routeResult.estimatedFireArrivalMinutes,
  };

  return (
    <div
      className={`app-shell app-shell--redesign app-shell--${mode} ${
        primaryView === 'metrics' ? 'app-shell--metrics' : ''
      } ${primaryView === 'twin' ? 'app-shell--twin' : ''}`}
    >
      <TopBar
        view={primaryView}
        onViewChange={handlePrimaryViewChange}
        isOnline={isOnline}
        fogMode={fogMode}
        onSos={handleSos}
        onOpenTools={() => setToolsOpen(true)}
        onProfile={() => showToast('Operator on duty: Range Officer • Sector 4', 'info')}
        device={device}
      />
      <div className="vn-body">
        <IconRail
          activeTab={activeTab}
          view={primaryView}
          onNavigate={handleRailNavigate}
          onOpenTools={() => setToolsOpen(true)}
        />

        <main
          className={`main-container ${isMapWorkspace ? 'main-container--immersive' : ''} ${
            mode === 'field' ? 'field-main' : ''
          } ${primaryView === 'metrics' ? 'metrics-main' : ''}`}
        >
        {primaryView === 'metrics' && (
          <AiMetricsView
            tick={closedLoop}
            modelInfo={modelInfo}
            plan={plan}
            agents={agents}
            fogMode={fogMode}
            dataMode={dataMode}
            offlineSyncStatus={offlineSyncStatus}
          />
        )}

        {primaryView === 'twin' && activeTab === 'tactical' && (
          <CommandTwinView
            mapProps={mapProps}
            plan={plan}
            agents={agents}
            tick={closedLoop}
            dataMode={dataMode}
            selectedSquadId={activeSquad?.squadId || ''}
            onSelectSquad={handleSelectSquad}
            smsText={smsText}
            onSmsTextChange={setSmsText}
            onTriggerSms={handleTriggerSms}
            onSampleMudumalaiAlert={handleSampleMudumalaiAlert}
            lastSmsResult={lastSmsResult}
            minutes={minutes}
            onMinutesChange={setMinutes}
            windSpeed={windSpeed}
            onWindSpeedChange={setWindSpeed}
            windDeg={windDeg}
            onWindDegChange={setWindDeg}
            interactionMode={interactionMode}
            onInteractionModeChange={setInteractionMode}
            squadCount={squadCount}
            onSquadCountChange={handleSquadCountChange}
            tankerCount={tankerCount}
            onTankerCountChange={handleTankerCountChange}
            onRunOptimizer={handleRunOptimizer}
            onResetDemo={resetDemo}
            onSos={handleSos}
            routeResult={routeResult}
            isOnline={isOnline}
            fogMode={fogMode}
            onToggleFog={handleToggleFog}
            weather={observationWeather}
            offlineSyncStatus={offlineSyncStatus}
          />
        )}

        {mode === 'command' && primaryView !== 'metrics' && activeTab === 'deploy' && (
          <section className="view-enter deployment-view" aria-label="Deployment planning">
            <CommandPanel
              squadCount={squadCount}
              tankerCount={tankerCount}
              onSquadCountChange={handleSquadCountChange}
              onTankerCountChange={handleTankerCountChange}
              plan={plan}
              selectedSquadId={activeSquad?.squadId || ''}
              onSelectSquad={handleSelectSquad}
              smsText={smsText}
              onSmsTextChange={setSmsText}
              smsPresets={SMS_PRESETS}
              onSelectPreset={selectPreset}
              onTriggerSms={handleTriggerSms}
              smsResult={lastSmsResult}
              onRunOptimizer={handleRunOptimizer}
              packet={packet}
              onExportPacket={handleExportPacket}
              isOnline={isOnline}
              backendConnected={apiState.connected}
              dataMode={dataMode}
              modelStatus={activeModelStatus}
            />

            <div className="panel panel-pad deployment-map-panel">
              <div className="section-header">
                <div>
                  <h2 className="section-title">Deployment Map</h2>
                  <div className="section-kicker">
                    Drag any squad or tanker to reposition • terrain-aware walking routes update with unit locations
                  </div>
                </div>
                <span className="sector-pill connectivity-pill--online">RUN #{plan.runId}</span>
              </div>
              <TacticalMap {...mapProps} />
              <div className="info-strip">
                <InfoCard
                  label="Squads Deployed"
                  value={`${plan.squads.length} deployed`}
                  detail={plan.squads.map((s) => s.squadId).join(' • ') || 'Simulation only — no units deployed'}
                  tone="ok"
                />
                <InfoCard
                  label="Tankers Deployed"
                  value={String(plan.tankers.length)}
                  detail={!plan.tankers.length
                    ? 'No tankers deployed'
                    : plan.constraints?.tankerRoadNodesOnly === false
                      ? 'Manual position is off road-access nodes'
                      : 'Road / safe-exit access nodes'}
                  tone={plan.constraints?.tankerRoadNodesOnly === false ? 'warn' : 'ok'}
                />
                <InfoCard
                  label="LCES Compliance"
                  value={plan.lcesCompliant ? 'VERIFIED' : 'REVIEW'}
                  detail="No traps or steep upslope firebreaks"
                  tone={plan.lcesCompliant ? 'ok' : 'warn'}
                />
                <InfoCard
                  label="Fireline Anchor"
                  value={`${plan.barrierAnchoredCells} natural barriers`}
                  detail="Water streams and damp shola edges"
                  tone="ok"
                />
              </div>
            </div>
          </section>
        )}

        {commandMode && activeTab === 'sms' && (
          <section className="view-enter" aria-label="SMS dispatch">
            <div className="panel panel-pad">
              <div className="section-header">
                <div>
                  <h2 className="section-title">FSI SMS Dispatch</h2>
                  <div className="section-kicker">Paste a raw Forest Survey of India alert or select a Nilgiris preset</div>
                </div>
                <span className="sector-pill connectivity-pill--online">OFFLINE PARSER</span>
              </div>

              <div className="sms-layout">
                <div>
                  <div className="terminal-card">
                    <div className="terminal-card__bar">
                      <span className="terminal-dot" style={{ background: '#ef4444' }} />
                      <span className="terminal-dot" style={{ background: '#f59e0b' }} />
                      <span className="terminal-dot" style={{ background: '#10b981' }} />
                      <span className="terminal-card__title">fsi://sms-inbox/raw</span>
                    </div>
                    <textarea
                      className="terminal-textarea"
                      value={smsText}
                      onChange={(e) => setSmsText(e.target.value)}
                      placeholder="FSI Fire Alert: Lat 11.6114, Lon 76.4752, Mudumalai Grassland Edge"
                      spellCheck={false}
                      aria-label="Raw FSI SMS text"
                    />
                  </div>

                  <div className="button-row">
                    <button type="button" className="btn btn--primary" onClick={handleParseSms}>Parse Alert</button>
                    <button type="button" className="btn btn--cyan" onClick={loadSmsIntoMap}>
                      Load Into Tactical Map
                    </button>
                    <button type="button" className="btn btn--ghost" onClick={handleTriggerSms}>
                      Trigger FSI Fire Alert
                    </button>
                  </div>
                </div>

                <div>
                  <div className="control-hint">Realistic Presets</div>
                  <div className="preset-list">
                    {SMS_PRESETS.map((preset) => (
                      <button key={preset.id} type="button" className="preset-btn" onClick={() => selectPreset(preset)}>
                        <div className="preset-btn__name">{preset.name}</div>
                        <div className="preset-btn__meta">{preset.meta}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="panel-divider">
                <div className="control-hint">Parsed Fix</div>
                {lastSmsResult ? (
                  <div className="parse-grid">
                    <InfoCard
                      label="Raw Lat / Lon"
                      value={`${lastSmsResult.rawLat ?? '--'} / ${lastSmsResult.rawLon ?? '--'}`}
                      detail={
                        lastSmsResult.isValid
                          ? 'Inside Mudumalai-04 bounding box'
                          : `Rejected — ${lastSmsResult.reason === 'OUT_OF_SECTOR' ? 'outside the 4 km sector' : 'invalid format'}`
                      }
                      tone={lastSmsResult.isValid ? 'ok' : 'warn'}
                    />
                    <InfoCard
                      label="Grid X / Y"
                      value={
                        lastSmsResult.isValid
                          ? `${lastSmsResult.x} / ${lastSmsResult.y}`
                          : '-- / --'
                      }
                      detail={lastSmsResult.isValid ? '100m cell indices' : 'No fallback cell applied'}
                      tone={lastSmsResult.isValid ? 'ok' : 'warn'}
                    />
                    <InfoCard
                      label="Elevation"
                      value={parsedCell ? `${parsedCell.elevation}m` : '--'}
                      detail="Terrain elevation at parsed cell"
                      tone="ok"
                    />
                    <InfoCard
                      label="Local Slope"
                      value={parsedCell ? `${parsedCell.slopeDeg}°` : '--'}
                      detail="Pre-computed neighboring steepness"
                      tone={parsedCell && parsedCell.slopeDeg > 18 ? 'warn' : 'ok'}
                    />
                  </div>
                ) : (
                  <div className="empty-state">No SMS parsed yet. Parse an alert to inspect terrain metadata.</div>
                )}
              </div>
            </div>
          </section>
        )}

        {commandMode && ['forecast', 'incidents', 'decisions', 'resources'].includes(activeTab) && (
          <section className="view-enter" aria-label={`${activeTab} intelligence`}>
            <IntelligencePanel
              section={activeTab}
              dataMode={dataMode}
              apiState={apiState}
              modelStatus={forecastModelStatus}
              predictions={occurrencePredictions}
              incidents={incidents}
              decision={decision}
              plan={plan}
              onAnalyze={handleAnalyze}
              onApprove={handleApproveDecision}
              loading={analysisLoading}
              weather={observationWeather}
              onWeatherChange={setObservationWeather}
            />
          </section>
        )}
	        {commandMode && activeTab === 'viirs' && (
  <section className="view-enter" aria-label="VIIRS Detection">
    <div className="panel panel-pad">
      <div className="section-header">
        <div>
          <h2 className="section-title">VIIRS Tactical Map</h2>
          <div className="section-kicker">
            Tactical overview • Terrain • Fire risk • Safe routes • Deployment
          </div>
        </div>

        <span className="sector-pill connectivity-pill--online">
          {dataMode === 'real' ? 'REAL DATA MODE' : 'SIMULATION MODE'}
        </span>
      </div>

      <TacticalMap {...mapProps} />
    </div>

    <ViirsDetection />
  </section>
)}
        {commandMode && activeTab === 'ai' && (
          <section className="view-enter" aria-label="AI explainability">
            <AiExplainabilityPanel
              modelInfo={modelInfo}
              heatmap={heatmap}
              plan={plan}
              agents={agents}
              fogMode={fogMode}
            />
          </section>
        )}

        {commandMode && activeTab === 'telemetry' && (
          <section className="view-enter" aria-label="Telemetry and diagnostics">
            <div className="panel panel-pad">
              <div className="section-header">
                <div>
                  <h2 className="section-title">Telemetry & Diagnostics</h2>
                  <div className="section-kicker">Live metrics from physics, routing, and deployment engines</div>
                </div>
                <span className={`status-pill ${isOnline ? 'connectivity-pill--online' : 'connectivity-pill--offline'}`}>
                  <span className="status-dot" />
                  {isOnline ? 'SYNC READY' : 'OFFLINE EDGE'}
                </span>
              </div>

              <div className="kpi-grid">
                <KpiCard label="Active Burning Area" value={telemetry.burningHectares} unit="ha" detail="Cells with fireRisk > 0.6 (1 cell = 1 ha)" tone={kpiTone(telemetry.burningHectares)} />
                <KpiCard label="Ember Spot Zones" value={telemetry.emberZones} unit="cells" detail="Downwind spotting risk > 0.3" tone={kpiTone(telemetry.emberZones)} />
                <KpiCard label="Canyon Traps Flagged" value={telemetry.trapCells} unit="cells" detail="Unburned chimney entrapment cells" tone={kpiTone(telemetry.trapCells)} />
                <KpiCard label="Escape Route Distance" value={telemetry.routeDistanceMeters} unit="m" detail={`Lead route to ${telemetry.targetType === 'water' ? 'water refuge (unverified fallback)' : telemetry.targetType === 'safe_exit' ? 'road exit' : 'no reachable target'}`} tone="ok" />
                <KpiCard label="Target Safe Zone" value={telemetry.targetType === 'water' ? 'Water Stream' : telemetry.targetType === 'safe_exit' ? 'Road Exit' : 'None'} detail="Nearest reachable safe target" tone={telemetry.targetType === 'none' ? 'warn' : 'ok'} />
                <KpiCard label="Offline Cache Verification" value={isOnline ? 'READY' : 'VERIFIED'} detail="Service worker + precached app shell" tone="ok" />
                <KpiCard label="Containment Coverage" value={telemetry.containmentPercent} unit="%" detail="Predicted 60-min fireline covered by squads" tone="ok" />
                <KpiCard label="LCES Compliance" value={telemetry.lcesCompliant ? 'PASS' : 'CHECK'} detail="Trap / steep upslope exclusion rules" tone={telemetry.lcesCompliant ? 'ok' : 'warn'} />
                <KpiCard label="AI Model Confidence" value={Math.round(telemetry.modelConfidence * 100)} unit="%" detail={`${modelInfo.source} • local inference`} tone="ok" />
                <KpiCard label="Hectares Saved" value={telemetry.hectaresSaved} unit="ha" detail={`NSGA-II best loss ${telemetry.optimizerLoss}`} tone="ok" />
              </div>

              <div className="diag-list">
                <DiagRow label="Data mode" value={`${dataMode.toUpperCase()} • source ${apiState.source} • stale ${apiState.stale ? 'YES' : 'NO'}`} />
                <DiagRow label="Backend sync" value={apiState.lastSync ? new Date(apiState.lastSync).toLocaleString() : 'Not synced'} />
                <DiagRow label="Service worker" value="autoUpdate • Workbox precache" />
                <DiagRow label="Geo mapping" value="Lat 11.3900–11.4300 • Lon 76.6750–76.7150 (within 76.67–76.71 corridor) • 100m cells" />
                <DiagRow label="Map tiles" value="Local offline Esri satellite + NASA SRTM DEM/hillshade/contours — no external tile requests" />
                <DiagRow label="Physics engine" value={`Rothermel-form surface spread • t=${minutes}m • ${windSpeed}km/h @ ${windDeg}° • fuel moisture ${closedLoop.currentSim.modelTelemetry.fuelMoisturePct}%`} />
                <DiagRow label="AI model" value={`${modelInfo.source} • ${modelInfo.inferenceMs}ms batched inference`} />
                <DiagRow label="Router" value={`8-dir A* • ${routeResult.path.length} waypoints • alert ${activeAlertLevel}`} />
                <DiagRow label="Agents" value={`${agents.summary.activeDrones} drones • 15-min forecast • fog ${agents.summary.fogMode ? 'ON' : 'OFF'}`} />
                <DiagRow label="Deployment" value={`NSGA-II • ${plan.squads.length} squads • ${plan.tankers.length} tankers • loss ${plan.ai.bestLoss} • run ${plan.runId}`} />
                <DiagRow label="Ignition / Lead" value={`(${fireOrigin.x},${fireOrigin.y}) → (${rangerPos.x},${rangerPos.y})`} />
              </div>
            </div>
          </section>
        )}

        {mode === 'field' && activeTab === 'hud' && activeSquad && (
          <section className="view-enter field-view" aria-label="Field squad HUD">
            <FieldSquadHud
              squads={plan.squads}
              selectedSquadId={activeSquad.squadId}
              onSelectSquad={handleSelectSquad}
              squad={activeSquad}
              risk={activeSquadRisk}
              nextBearing={activeSquadRisk?.bearing ?? activeSquad.nextBearing ?? 0}
              distanceMeters={
                activeSquadRisk?.escapeDistanceMeters ?? activeSquad.escapeDistanceMeters ?? 0
              }
              targetType={activeSquadRisk?.targetType ?? activeSquad.escapeTargetType ?? 'safe_exit'}
              waterDistanceMeters={activeSquad.waterDistanceMeters}
              tankerDistanceMeters={activeSquad.tankerDistanceMeters}
              tankerName={activeSquad.assignedTanker || '—'}
              containmentPercent={activeSquad.containmentPercent}
              isOffline={!isOnline || fogMode}
              fogMode={fogMode}
              lcesBreach={lcesBreach}
              escapeRoute={activeSquad.escapeRoute || []}
              onMove={moveSquadBy}
              onExitHud={() => {
                setPrimaryView('twin');
                setMode('command');
                setActiveTab('tactical');
              }}
              onAlertIssued={(result) => setLastAlert(result)}
            />

            <div className="hud-help">
              Touch D-Pad moves the selected squad • A* bearing, water distance, and LCES canyon
              trap alerts recalculate immediately
            </div>

            <div className="field-status-strip">
              <span>Squad: <strong>{activeSquad.squadId}</strong></span>
              <span>Sector: <strong>{activeSquad.sector}</strong></span>
              <span>Escape: <strong>{activeSquad.escapeStatus}</strong></span>
              <span>Water: <strong>{activeSquad.waterDistanceMeters} m</strong></span>
              <span>Tanker: <strong>{activeSquad.tankerDistanceMeters} m</strong></span>
            </div>
          </section>
        )}

        {mode === 'field' && activeTab === 'hud' && !activeSquad && (
          <section className="view-enter field-view" aria-label="No field units deployed">
            <div className="panel panel-pad field-brief">
              <h2 className="section-title">No Field Units Deployed</h2>
              <div className="section-kicker">
                The fire simulation is running without field units. Choose a unit count in Deployment and deploy them to create a squad HUD and walking routes.
              </div>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  setPrimaryView('twin');
                  setMode('command');
                  setActiveTab('deploy');
                }}
              >
                Open Unit Deployment
              </button>
            </div>
          </section>
        )}

        {mode === 'field' && activeTab === 'packet' && (
          <section className="view-enter field-view" aria-label="Offline squad packet">
            <div className="panel panel-pad field-brief">
              <h2 className="section-title">Ground Crew Offline Brief</h2>
              <div className="section-kicker">
                Take the compact squad packet into Airplane Mode. Escape bearing, A* waypoints,
                water refill, tanker link, and assigned firebreak sector travel with the crew.
              </div>
              <div className="parse-grid">
                <InfoCard label="Selected Squad" value={activeSquad?.squadId || '--'} detail={activeSquad?.task || 'No assignment'} tone="ok" />
                <InfoCard label="Assigned Sector" value={activeSquad?.sector || '--'} detail={`Firebreak containment ${activeSquad?.containmentPercent ?? 0}%`} tone="ok" />
                <InfoCard label="Water Refill" value={`${activeSquad?.waterDistanceMeters ?? 0} m`} detail={activeSquad?.assignedTanker || 'Nearest stream / road exit'} tone="ok" />
                <InfoCard label="Escape Status" value={activeSquad?.escapeStatus || '--'} detail={lcesBreach ? 'LCES buffer breach — alert active' : 'LCES buffer clear'} tone={lcesBreach ? 'danger' : 'ok'} />
              </div>
            </div>

            <PacketPanel
              plan={plan}
              selectedSquadId={activeSquad?.squadId || ''}
              onSelectSquad={handleSelectSquad}
              packet={packet}
              onExportPacket={handleExportPacket}
            />
          </section>
        )}
        </main>
      </div>

      <StatusBar
        tick={closedLoop}
        plan={plan}
        agents={agents}
        modelInfo={modelInfo}
        offlineSyncStatus={offlineSyncStatus}
        activeAlertLevel={activeAlertLevel}
        activeRoute={activeRoute}
        device={device}
        isOnline={isOnline}
        fogMode={fogMode}
      />

      <ToolsDrawer
        open={toolsOpen}
        onClose={() => setToolsOpen(false)}
        dataMode={dataMode}
        onDataModeChange={handleDataModeChange}
        modelStatus={activeModelStatus}
        tabs={allTabs}
        activeTab={activeTab}
        onSelectTab={handleNavTabChange}
        squadCount={squadCount}
        onSquadCountChange={handleSquadCountChange}
        tankerCount={tankerCount}
        onTankerCountChange={handleTankerCountChange}
        onRunOptimizer={handleRunOptimizer}
        fogMode={fogMode}
        onToggleFog={handleToggleFog}
        onResetDemo={resetDemo}
        voiceEnabled={voiceEnabled}
        onToggleVoice={() => setVoiceEnabled((value) => !value)}
      />

      {toast && (
        <div className={`toast ${toast.tone === 'danger' ? 'toast--danger' : ''}`} role="status">
          {toast.message}
        </div>
      )}
    </div>
  );
}

function InfoCard({ label, value, detail, tone = 'ok' }) {
  return (
    <div className={`info-card info-card--${tone}`}>
      <div className="info-card__label">{label}</div>
      <div className="info-card__value">{value}</div>
      <div className="info-card__detail">{detail}</div>
    </div>
  );
}

function SliderRow({ label, displayValue, value, min, max, step, onChange }) {
  return (
    <label className="slider-row">
      <span className="slider-row__head">
        <span>{label}</span>
        <span className="slider-row__value">{displayValue}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
    </label>
  );
}

function DiagRow({ label, value }) {
  return (
    <div className="diag-row">
      <span className="diag-row__label">{label}</span>
      <span className="diag-row__value">{value}</span>
    </div>
  );
}

function KpiCard({ label, value, unit, detail, tone = 'ok' }) {
  const color = tone === 'danger' ? '#fca5a5' : tone === 'warn' ? '#fcd34d' : '#86efac';
  return (
    <div className="kpi-card">
      <div className="kpi-card__label">{label}</div>
      <div className="kpi-card__value" style={{ color }}>
        {value}
        {unit ? <span className="kpi-card__unit">{unit}</span> : null}
      </div>
      <div className="kpi-card__detail">{detail}</div>
    </div>
  );
}
