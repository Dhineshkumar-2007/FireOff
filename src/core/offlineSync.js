/**
 * [PILLAR 4 / STEP D] Offline Edge Sync — Airplane Mode squad packets
 *
 * Packages each squad's mission state (containment coordinates, tanker/water
 * distance, escape waypoints, active LCES alerts) into a compact JSON packet
 * that is stored in the browser Cache Storage (same origin used by the
 * vite-plugin-pwa Workbox service worker) and mirrored to localStorage.
 *
 * No network, paid API or external service is required. In simulator mode all
 * contents are explicitly tagged SIMULATED/PREDICTED.
 */

export const OFFLINE_STATE_SCHEMA = 'vr-edge-offline-state-v1';
export const OFFLINE_STATE_CACHE = 'vr-offline-state-v1';
export const OFFLINE_STATE_URL = '/__offline_state__/vr-edge-state.json';
export const OFFLINE_STORAGE_KEY = 'vr-edge-offline-state-v1';

function round(value, digits = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function toTuple(point) {
  if (Array.isArray(point)) return [Number(point[0]) || 0, Number(point[1]) || 0];
  if (point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y))) {
    return [Number(point.x), Number(point.y)];
  }
  return null;
}

function compactPoints(points, limit = 48) {
  if (!Array.isArray(points)) return [];
  const out = [];
  for (const point of points.slice(0, limit)) {
    const tuple = toTuple(point);
    if (tuple) out.push(tuple);
  }
  return out;
}

function hasBrowserCache() {
  return typeof caches !== 'undefined' && typeof caches.open === 'function';
}

function hasLocalStorage() {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage !== null &&
      typeof localStorage.getItem === 'function' &&
      typeof localStorage.setItem === 'function'
    );
  } catch {
    return false;
  }
}

function resolveCacheUrl(url = OFFLINE_STATE_URL) {
  if (/^https?:\/\//i.test(url)) return url;
  const origin = typeof location !== 'undefined' && location.origin ? location.origin : 'http://localhost';
  return new URL(url, origin).toString();
}

/**
 * Build one compact squad mission packet.
 */
export function buildSquadMission(plan, squad, agents, index = 0) {
  const risk = (agents?.squadRisks || []).find((item) => item.squadId === squad.squadId) || null;
  const containment = compactPoints(squad.containmentCells || [], 32);
  const escape = compactPoints(squad.escapeRoute || squad.safeEscapeRoute || [], 48);
  const safetyStatus =
    risk?.safetyStatus || squad.safetyStatus || 'UNKNOWN';
  const rawLevel = risk?.level || squad.escapeAlertLevel || 'UNKNOWN';
  // Never label an unverified route SAFE in the offline packet.
  const level = rawLevel === 'SAFE' && safetyStatus !== 'SAFE' ? 'WARNING' : rawLevel;
  const lcesAlert = Boolean(
    level === 'TRAP' ||
      safetyStatus === 'UNSAFE' ||
      risk?.breach ||
      squad.lcesBreach ||
      squad.escapeAlertLevel === 'TRAP',
  );
  const position = toTuple(squad.position) || [0, 0];
  const nearestWater = squad.nearestWaterCell
    ? toTuple(squad.nearestWaterCell)
    : null;
  const routeVerified = safetyStatus === 'SAFE' && level === 'SAFE';

  return {
    id: squad.squadId || `squad-${index + 1}`,
    sector: squad.sector || 'UNASSIGNED',
    task: squad.task || 'STANDBY',
    position,
    containment,
    containmentPercent: Math.round(Number(squad.containmentPercent) || 0),
    tanker: squad.assignedTanker || 'UNASSIGNED',
    tankerDistanceMeters: Math.round(Number(squad.tankerDistanceMeters) || 0),
    waterDistanceMeters: Math.round(Number(squad.waterDistanceMeters) || 0),
    nearestWater,
    escape,
    escapeBearingDeg: Math.round(Number(risk?.bearing ?? squad.nextBearing ?? 0)),
    escapeDistanceMeters: Math.round(Number(risk?.escapeDistanceMeters ?? squad.escapeDistanceMeters) || 0),
    escapeTargetType: risk?.targetType || squad.escapeTargetType || 'none',
    safetyStatus,
    routeVerified,
    lcesAlert,
    lcesReason:
      risk?.reason ||
      (lcesAlert
        ? 'LCES buffer breached'
        : routeVerified
          ? 'Route verified safe'
          : 'Escape route not verified safe'),
    advice:
      risk?.advice ||
      (routeVerified
        ? 'Hold sector, monitor neural fire front'
        : 'Escape route not verified safe — confirm with command before moving'),
    etaMinutes: risk?.estimatedEvacuationTimeMinutes != null
      ? round(risk.estimatedEvacuationTimeMinutes, 1)
      : squad.estimatedEvacuationTimeMinutes != null
        ? round(squad.estimatedEvacuationTimeMinutes, 1)
        : null,
    fireArrivalMinutes: risk?.estimatedFireArrivalMinutes != null
      ? round(risk.estimatedFireArrivalMinutes, 1)
      : null,
  };
}

/**
 * Build the complete offline edge state packet for all squads.
 */
export function buildOfflineStatePacket({ plan, agents, context = {}, generatedAt = null } = {}) {
  const squads = (plan?.squads || []).map((squad, index) =>
    buildSquadMission(plan, squad, agents, index),
  );
  const activeAlerts = squads
    .filter((squad) => squad.lcesAlert || squad.safetyStatus === 'WARNING' || squad.safetyStatus === 'TRAP')
    .map((squad) => ({
      squadId: squad.id,
      sector: squad.sector,
      level: squad.safetyStatus,
      lcesAlert: squad.lcesAlert,
      bearingDeg: squad.escapeBearingDeg,
      escapeDistanceMeters: squad.escapeDistanceMeters,
      message: squad.advice,
    }));

  const packet = {
    schema: OFFLINE_STATE_SCHEMA,
    generatedAt: generatedAt || new Date().toISOString(),
    labels: ['SIMULATED', 'PREDICTED'],
    dataMode: context.dataMode || 'simulation',
    context: {
      runId: context.runId ?? plan?.runId ?? 0,
      fireOrigin: toTuple(context.fireOrigin),
      windDeg: Math.round(Number(context.windDeg) || 0),
      windSpeed: Math.round(Number(context.windSpeed) || 0),
      minutes: Math.round(Number(context.minutes) || 0),
      horizonMinutes: Math.round(Number(context.horizonMinutes) || 60),
      fogMode: Boolean(context.fogMode),
      modelSource: context.modelSource || 'deterministic-fallback',
      inferenceMs: round(context.inferenceMs, 2),
      uncertaintyMean: round(context.uncertaintyMean, 4),
      uncertaintyReductionPercent: round(context.uncertaintyReductionPercent, 2),
      containmentPercent: Math.round(Number(plan?.containmentPercent) || 0),
      lcesCompliant: Boolean(plan?.lcesCompliant),
    },
    alerts: activeAlerts,
    squads,
  };

  return packet;
}

export function encodeOfflineState(packet) {
  return JSON.stringify(packet);
}

export function estimateOfflineStateBytes(packet) {
  return encodeOfflineState(packet).length;
}

/**
 * Synchronous localStorage mirror (works without async Cache API access).
 */
export function persistOfflineStateLocal(packet) {
  if (!hasLocalStorage()) return false;
  try {
    localStorage.setItem(OFFLINE_STORAGE_KEY, encodeOfflineState(packet));
    return true;
  } catch {
    return false;
  }
}

export function loadOfflineStateLocal() {
  if (!hasLocalStorage()) return null;
  try {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Cache the packet in Cache Storage (the same origin storage used by the
 * Workbox service worker) and mirror to localStorage as a synchronous backup.
 *
 * @returns {Promise<{cached: boolean, localStorage: boolean, bytes: number, cacheName: string, url: string, savedAt: string}>}
 */
export async function cacheOfflineState(packet, options = {}) {
  const json = encodeOfflineState(packet);
  const localSaved = persistOfflineStateLocal(packet);
  let cacheSaved = false;
  const url = resolveCacheUrl(options.url || OFFLINE_STATE_URL);

  if (hasBrowserCache()) {
    try {
      const cache = await caches.open(options.cacheName || OFFLINE_STATE_CACHE);
      const request = new Request(url, { method: 'GET' });
      const response = new Response(json, {
        headers: {
          'Content-Type': 'application/json',
          'X-VR-Offline-Sync': 'edge-airplane-mode',
        },
      });
      await cache.put(request, response);
      cacheSaved = true;
    } catch {
      cacheSaved = false;
    }
  }

  return {
    cached: cacheSaved,
    localStorage: localSaved,
    bytes: json.length,
    cacheName: options.cacheName || OFFLINE_STATE_CACHE,
    url,
    savedAt: new Date().toISOString(),
  };
}

/**
 * Restore the last synced packet from Cache Storage, falling back to localStorage.
 */
export async function restoreOfflineState(options = {}) {
  const url = resolveCacheUrl(options.url || OFFLINE_STATE_URL);
  if (hasBrowserCache()) {
    try {
      const cache = await caches.open(options.cacheName || OFFLINE_STATE_CACHE);
      const response = await cache.match(new Request(url, { method: 'GET' }));
      if (response) {
        const packet = await response.json();
        return { packet, source: 'cache-storage' };
      }
    } catch {
      // Fall through to localStorage.
    }
  }
  const local = loadOfflineStateLocal();
  return local ? { packet: local, source: 'local-storage' } : { packet: null, source: 'none' };
}

/**
 * Inspect offline cache readiness for the UI / telemetry panel.
 */
export async function getOfflineStateStatus(options = {}) {
  const restored = await restoreOfflineState(options);
  const packet = restored.packet;
  return {
    ready: Boolean(packet),
    source: restored.source,
    schema: packet?.schema || OFFLINE_STATE_SCHEMA,
    squads: packet?.squads?.length ?? 0,
    alerts: packet?.alerts?.length ?? 0,
    generatedAt: packet?.generatedAt || null,
    bytes: packet ? encodeOfflineState(packet).length : 0,
    cacheName: options.cacheName || OFFLINE_STATE_CACHE,
  };
}

export default {
  OFFLINE_STATE_SCHEMA,
  OFFLINE_STATE_CACHE,
  OFFLINE_STATE_URL,
  OFFLINE_STORAGE_KEY,
  buildSquadMission,
  buildOfflineStatePacket,
  encodeOfflineState,
  estimateOfflineStateBytes,
  persistOfflineStateLocal,
  loadOfflineStateLocal,
  cacheOfflineState,
  restoreOfflineState,
  getOfflineStateStatus,
};
