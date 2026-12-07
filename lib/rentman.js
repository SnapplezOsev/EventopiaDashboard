// C:\Users\emilr\Documents\Projects\EventopiaDashboard\lib\rentman.js

const getBaseUrl = () => process.env.RENTMAN_API_BASE_URL || 'https://api.rentman.net';
const getToken = () => process.env.RENTMAN_API_TOKEN;

// Concurrency limiter to protect Rentman rate limits and prevent socket exhaustion / fetch failed
const MAX_CONCURRENT = 5;
let activeRequests = 0;
const queue = [];

function dequeue() {
  while (activeRequests < MAX_CONCURRENT && queue.length > 0) {
    const { fn, signal, resolve, reject } = queue.shift();
    if (signal?.aborted) {
      reject(new DOMException('Request aborted while queued', 'AbortError'));
      continue;
    }
    activeRequests++;
    fn()
      .then(resolve)
      .catch(reject)
      .finally(() => {
        activeRequests--;
        dequeue();
      });
  }
}

function rateLimitedFetch(fn, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Request aborted', 'AbortError'));
      return;
    }
    queue.push({ fn, signal, resolve, reject });
    dequeue();
  });
}

// In-flight request deduplication and micro-cache for GET requests
if (!globalThis._rentmanGetCache) {
  globalThis._rentmanGetCache = new Map();
}
if (!globalThis._rentmanInFlightRequests) {
  globalThis._rentmanInFlightRequests = new Map();
}
const getCache = globalThis._rentmanGetCache;
const inFlightRequests = globalThis._rentmanInFlightRequests;

function getTtlForPath(path) {
  // Reference data like projects, subprojects, crew, vehicles, contacts, statuses change infrequently
  if (/^\/(projects|subprojects|crew|vehicles|contacts|statuses|projectstatuses|taskstatuses|projectfunctiongroups)/.test(path)) {
    return 5 * 60 * 1000; // 5 minutes
  }
  return 60 * 1000; // 60 seconds default
}

export async function fetchRentman(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const token = getToken();

  if (!token) {
    throw new Error('RENTMAN_API_TOKEN is missing from environment variables');
  }

  // Cache and in-flight deduplication only for pure GET requests without custom headers/bodies
  if (method === 'GET' && !options.noCache) {
    const cached = getCache.get(path);
    const ttl = getTtlForPath(path);
    if (cached && (Date.now() - cached.timestamp < ttl)) {
      return cached.data;
    }

    if (inFlightRequests.has(path)) {
      return inFlightRequests.get(path);
    }
  }

  const execRequest = async (attempt = 0) => {
    const url = `${getBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
    const timeoutSignal = AbortSignal.timeout(20000);
    const combinedSignal = options.signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([options.signal, timeoutSignal])
      : (options.signal || timeoutSignal);

    const { headers: optHeaders, signal: _ignoredSignal, noCache: _ignoredNoCache, ...restOptions } = options;
    const response = await fetch(url, {
      method,
      ...restOptions,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...optHeaders,
      },
      signal: combinedSignal,
    });

    if (response.status === 429 && attempt < 2) {
      const retryAfterSec = parseInt(response.headers.get('Retry-After') || '1', 10);
      const delayMs = Math.min(Math.max((Number.isFinite(retryAfterSec) ? retryAfterSec : 1) * 1000, 600), 3000);
      await new Promise(r => setTimeout(r, delayMs));
      return execRequest(attempt + 1);
    }

    if (!response.ok) {
      let errorMsg = `Rentman API Error: ${response.status} ${response.statusText}`;
      try {
        const errorData = await response.json();
        errorMsg += ` - ${JSON.stringify(errorData)}`;
      } catch (e) {
        // not JSON
      }
      throw new Error(errorMsg);
    }

    if (response.status === 204) {
      return null;
    }

    const data = await response.json();

    if (method === 'GET' && !options.noCache) {
      getCache.set(path, { data, timestamp: Date.now() });
    }

    return data;
  };

  const reqPromise = rateLimitedFetch(execRequest, options.signal);

  if (method === 'GET' && !options.noCache) {
    inFlightRequests.set(path, reqPromise);
    reqPromise.finally(() => {
      inFlightRequests.delete(path);
    });
  }

  return reqPromise;
}

export function clearRentmanApiCache() {
  getCache.clear();
}

export async function postRentman(path, body) {
  clearRentmanApiCache();
  return fetchRentman(path, {
    method: 'POST',
    body: JSON.stringify(body),
    noCache: true
  });
}

export async function putRentman(path, body) {
  clearRentmanApiCache();
  return fetchRentman(path, {
    method: 'PUT',
    body: JSON.stringify(body),
    noCache: true
  });
}

export async function deleteRentman(path) {
  clearRentmanApiCache();
  return fetchRentman(path, {
    method: 'DELETE',
    noCache: true
  });
}

export function extractId(refPath) {
  if (typeof refPath === 'number') return refPath;
  if (typeof refPath !== 'string') return null;
  const parts = refPath.split('/').filter(Boolean);
  const id = parts.length > 0 ? parseInt(parts[parts.length - 1], 10) : null;
  return Number.isNaN(id) ? null : id;
}
