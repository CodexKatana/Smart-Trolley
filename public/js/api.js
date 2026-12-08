const ENDPOINTS = new Set(['/api/health', '/api/catalog', '/api/trolley/evaluate', '/api/trolley/analyze']);

/** Request one supported relative Smart-Trolley API endpoint. @param {string} endpoint Relative endpoint. @param {RequestInit} options Fetch options. @returns {Promise<{payload:object,latencyMs:number}>} Parsed response and latency. */
export async function requestApi(endpoint, options = {}) {
  if (!ENDPOINTS.has(endpoint)) throw new TypeError('Unsupported Smart-Trolley API endpoint.');
  const started = globalThis.performance?.now?.() ?? Date.now();
  const response = await fetch(endpoint, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
  const payload = await response.json().catch(() => ({ ok: false, error: 'The server returned an unreadable response.' }));
  if (!response.ok || payload.ok === false) throw new Error(payload.error || `Request failed (${response.status}).`);
  return { payload, latencyMs: Math.round((globalThis.performance?.now?.() ?? Date.now()) - started) };
}

/** Read health status. @returns {Promise<{payload:object,latencyMs:number}>} Health response. */
export function getHealth() { return requestApi('/api/health'); }

/** Read the backend SKU catalog. @returns {Promise<{payload:object,latencyMs:number}>} Catalog response. */
export function getCatalog() { return requestApi('/api/catalog'); }

/** Evaluate a trolley action. @param {object} body Exact evaluate request envelope. @returns {Promise<{payload:object,latencyMs:number}>} Evaluation response. */
export function evaluateTrolley(body) { return requestApi('/api/trolley/evaluate', { method: 'POST', body: JSON.stringify(body) }); }

/** Request the backend operational recommendation. @param {object} body Exact analyze request envelope. @returns {Promise<{payload:object,latencyMs:number}>} Analyze response. */
export function analyzeTrolley(body) { return requestApi('/api/trolley/analyze', { method: 'POST', body: JSON.stringify(body) }); }
