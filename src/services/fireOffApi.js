/**
 * Optional local FastAPI bridge.
 *
 * FireOff remains functional without this service. Backend responses are
 * cached where appropriate and a cached snapshot is always labelled CACHED /
 * stale — it is never presented as a live observation or verified model output.
 */

const ENV = import.meta.env || {};
const API_BASE = (
  ENV.VITE_FIREOFF_API_URL ||
  (ENV.DEV ? '' : 'http://localhost:8000')
).replace(/\/$/, '');

const REQUEST_TIMEOUT_MS = 3500;
const OPERATION_TIMEOUT_MS = 15000;

function cacheKey(path) {
  return `fireoff:api:${path}`;
}

function readCache(path) {
  try {
    const raw = localStorage.getItem(cacheKey(path));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(path, value) {
  try {
    localStorage.setItem(cacheKey(path), JSON.stringify(value));
  } catch {
    /* storage may be unavailable */
  }
}

async function request(
  path,
  options = {},
  useCache = true,
  timeoutMs = REQUEST_TIMEOUT_MS,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(detail.detail || `HTTP ${response.status}`);
    }

    const data = await response.json();

    if (useCache) {
      writeCache(path, data);
    }

    return {
      data,
      cached: false,
      stale: false,
      source: 'LOCAL_BACKEND',
      provenance: 'LIVE_REQUEST',
    };
  } catch (error) {
    const cached = useCache ? readCache(path) : null;

    return {
      data: cached,
      cached: Boolean(cached),
      stale: Boolean(cached),
      source: cached ? 'CACHED_SNAPSHOT' : 'UNAVAILABLE',
      provenance: cached ? 'CACHED' : 'UNKNOWN',
      error: error?.name === 'AbortError'
        ? 'Local backend timed out'
        : String(error?.message || error),
    };
  } finally {
    clearTimeout(timer);
  }
}

function post(path, body, useCache = false, timeoutMs = REQUEST_TIMEOUT_MS) {
  return request(
    path,
    {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    },
    useCache,
    timeoutMs,
  );
}

export const fireOffApi = {
  baseUrl: API_BASE,

  health: () => request('/api/health', {}, true),

  modelStatus: () => request('/api/model/status', {}, true),

  forecastPredict: (payload) =>
    post('/api/v1/forecast/predict', payload, false, OPERATION_TIMEOUT_MS),
  forecastMetadata: () => request('/api/v1/forecast/metadata', {}, true),
  forecastHealth: () => request('/api/v1/forecast/health', {}, true),
  forecastEvaluation: () => request('/api/v1/forecast/evaluation', {}, true),

  // Legacy occurrence prediction endpoint (kept for compatibility).
  predictBatch: (records) =>
    post('/api/prediction/occurrence/batch', { records }, true, OPERATION_TIMEOUT_MS),

  routeSafety: (payload) =>
    post('/api/v1/routes/safety', payload, false, OPERATION_TIMEOUT_MS),

  incidents: () => request('/api/incidents', {}, true),
  incidentStatus: () => request('/api/incidents/status', {}, false),
  refreshIncidents: () =>
    post('/api/incidents/refresh', {}, false, OPERATION_TIMEOUT_MS),
  updateIncidentLifecycle: (incidentId, payload) =>
    post(
      `/api/incidents/${encodeURIComponent(incidentId)}/lifecycle`,
      payload,
      false,
    ),

  simulate: (payload) =>
    post('/api/simulation/run', payload, false, OPERATION_TIMEOUT_MS),

  analyze: (payload) =>
    post('/api/decisions/analyze', payload, false, OPERATION_TIMEOUT_MS),
  listDecisions: () => request('/api/decisions', {}, false),
  getDecision: (decisionId) =>
    request(`/api/decisions/${encodeURIComponent(decisionId)}`, {}, false),
  decisionHistory: (decisionId) =>
    request(`/api/decisions/${encodeURIComponent(decisionId)}/history`, {}, false),
  approve: (payload) => post('/api/decisions/approve', payload, false),
  modifyDecision: (payload) => post('/api/decisions/modify', payload, false),
  reportExecution: (payload) =>
    post('/api/decisions/report-execution', payload, false),
  closeDecision: (payload) => post('/api/decisions/close', payload, false),

  optimize: (payload) =>
    post('/api/resources/optimize', payload, false, OPERATION_TIMEOUT_MS),

  // VIIRS historical detection-pattern model
  viirsStatus: () => request('/api/viirs/status', {}, false),
  predictViirs: (weatherData) => post('/api/viirs/predict', weatherData, false),
};
