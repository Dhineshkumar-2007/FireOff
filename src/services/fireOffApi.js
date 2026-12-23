
/**
 * Optional local FastAPI bridge.
 *
 * FireOff remains functional without this service.
 * Backend responses are cached where appropriate.
 */

const API_BASE = (
  import.meta.env.VITE_FIREOFF_API_URL ||
  (import.meta.env.DEV ? '' : 'http://localhost:8000')
).replace(/\/$/, '');

const REQUEST_TIMEOUT_MS = 3500;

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

async function request(path, options = {}, useCache = true) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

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
    };
  } catch (error) {
    const cached = useCache ? readCache(path) : null;

    return {
      data: cached,
      cached: Boolean(cached),
      stale: Boolean(cached),
      source: cached ? 'CACHED_SNAPSHOT' : 'UNAVAILABLE',
      error: error?.name === 'AbortError'
        ? 'Local backend timed out'
        : String(error?.message || error),
    };
  } finally {
    clearTimeout(timer);
  }
}

function post(path, body, useCache = false) {
  return request(
    path,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
    useCache
  );
}

export const fireOffApi = {
  baseUrl: API_BASE,

  health: () => request('/api/health', {}, true),

  modelStatus: () => request('/api/model/status', {}, true),

  incidents: () => request('/api/incidents', {}, true),

  predictBatch: (records) =>
    post('/api/prediction/occurrence/batch', { records }, true),

  simulate: (payload) =>
    post('/api/simulation/run', payload, false),

  analyze: (payload) =>
    post('/api/decisions/analyze', payload, false),

  approve: (payload) =>
    post('/api/decisions/approve', payload, false),

  optimize: (payload) =>
    post('/api/resources/optimize', payload, false),

  // VIIRS historical detection-pattern model
  viirsStatus: () =>
    request('/api/viirs/status', {}, false),

  predictViirs: (weatherData) =>
    post('/api/viirs/predict', weatherData, false),
};
