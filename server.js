'use strict';

require('dotenv').config({ quiet: true });
const express = require('express');
const http = require('node:http');
const path = require('node:path');
const { CATALOG, validateAndCalculate } = require('./trolleyEngine');

const PORT = Number(process.env.PORT) || 3000;
const BODY_LIMIT = '16kb';
const MAX_STATE_ITEMS = 200;
const MAX_QUANTITY = 1_000_000;
const MAX_WEIGHT_KG = 100_000;
const MAX_BUDGET = 10_000_000;
const MAX_SKU_LENGTH = 64;
const MAX_SHIFT_LABEL_LENGTH = 80;
const MAX_CONTEXT_LENGTH = 500;
const MAX_RECOMMENDATION_LENGTH = 1200;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 180;
const RATE_MAX_KEYS = 10_000;
const RATE_PRUNE_INTERVAL_MS = 60_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_CONFIG = Object.freeze({ maxWeightKg: 100, maxBudget: 1000, contextNote: '' });
const EVALUATE_ACTIONS = new Set(['add', 'remove', 'updateConfig', 'reset', 'quickScan']);
const API_METHODS = Object.freeze({
  '/health': 'GET',
  '/catalog': 'GET',
  '/trolley/evaluate': 'POST',
  '/trolley/analyze': 'POST'
});

/**
 * Write one bounded operational log message; requests and credentials are never logged.
 * @param {'info'|'error'} level Log severity.
 * @param {string} message Safe, non-request message.
 * @returns {void}
 */
function log(level, message) {
  if (process.env.NODE_ENV === 'test') return;
  const safeMessage = String(message).slice(0, 300);
  if (level === 'error') console.error(`[Smart-Trolley] ${safeMessage}`);
  else console.log(`[Smart-Trolley] ${safeMessage}`);
}

/**
 * Determine whether a value is a plain JSON object.
 * @param {unknown} value Candidate value.
 * @returns {boolean} True for ordinary or null-prototype objects only.
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Remove control characters, trim, and cap a validated string.
 * @param {string} value Input text.
 * @param {number} maxLength Maximum retained UTF-16 code units.
 * @returns {string} Safe bounded text.
 */
function cleanText(value, maxLength) {
  return value.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, maxLength);
}

/**
 * Build a consistent validation result.
 * @param {string} message Safe client-facing validation message.
 * @returns {{ok:false,error:string}} Validation failure.
 */
function invalid(message) {
  return { ok: false, error: message };
}

/**
 * Copy state fields through an allowlist and normalize item lines.
 * @param {unknown} input Candidate state.
 * @param {{evaluate:boolean}} options Select the existing evaluate error wording.
 * @returns {{ok:boolean,error?:string,value?:object}} A fresh state containing only supported fields.
 */
function validateState(input, options = {}) {
  if (!isPlainObject(input)) return invalid('state must be an object.');
  const state = {};
  for (const [field, max] of [['maxWeightKg', MAX_WEIGHT_KG], ['maxBudget', MAX_BUDGET]]) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) continue;
    const value = input[field];
    if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) > max) {
      return invalid(`${field} exceeds the supported maximum of ${max}.`);
    }
    state[field] = value;
  }
  if (Object.prototype.hasOwnProperty.call(input, 'contextNote')) {
    if (typeof input.contextNote !== 'string') return invalid('contextNote must be a string.');
    state.contextNote = cleanText(input.contextNote, MAX_CONTEXT_LENGTH);
  }
  if (Object.prototype.hasOwnProperty.call(input, 'items')) {
    if (!Array.isArray(input.items)) return invalid(options.evaluate ? 'state.items must be an array.' : 'items must be an array.');
    if (input.items.length > MAX_STATE_ITEMS) return invalid(`items must contain at most ${MAX_STATE_ITEMS} entries.`);
    const items = [];
    for (let index = 0; index < input.items.length; index += 1) {
      const line = input.items[index];
      if (!isPlainObject(line)) return invalid(`items[${index}] must be an object with sku and quantity.`);
      if (typeof line.sku !== 'string' || !line.sku.trim()) return invalid(`items[${index}].sku must be a non-empty string.`);
      const sku = cleanText(line.sku, MAX_SKU_LENGTH);
      if (line.sku.trim().length > MAX_SKU_LENGTH) return invalid(`items[${index}].sku must be at most ${MAX_SKU_LENGTH} characters.`);
      if (typeof line.quantity === 'number' && Number.isFinite(line.quantity) && Math.abs(line.quantity) > MAX_QUANTITY) {
        return invalid(`items[${index}].quantity exceeds the supported maximum of ${MAX_QUANTITY}.`);
      }
      items.push({ sku, quantity: line.quantity });
    }
    state.items = items;
  }
  return { ok: true, value: state };
}

/**
 * Structurally validate an evaluate request and copy only action-specific fields.
 * Semantic values such as non-positive quantities are left to the existing engine checks.
 * @param {unknown} body Parsed request body.
 * @returns {{ok:boolean,error?:string,value?:object}} Validated request envelope.
 */
function validateEvaluateRequest(body) {
  if (!isPlainObject(body)) return invalid('Request body must be a JSON object.');
  if (typeof body.action !== 'string' || !EVALUATE_ACTIONS.has(body.action)) {
    return invalid('action must be one of: add, remove, updateConfig, reset, quickScan.');
  }
  const value = { action: body.action };
  if (body.shiftLabel !== undefined) {
    if (typeof body.shiftLabel !== 'string') return invalid('shiftLabel must be a string.');
    value.shiftLabel = cleanText(body.shiftLabel, MAX_SHIFT_LABEL_LENGTH);
  }
  if (body.action !== 'reset' && Object.prototype.hasOwnProperty.call(body, 'state')) {
    const state = validateState(body.state, { evaluate: true });
    if (!state.ok) return state;
    value.state = state.value;
  }
  if (body.action === 'add' || body.action === 'remove') {
    if (!isPlainObject(body.item)) return invalid('item must contain sku and quantity.');
    if (typeof body.item.sku !== 'string' || !body.item.sku.trim()) return invalid('item.sku must be a non-empty string.');
    if (body.item.sku.trim().length > MAX_SKU_LENGTH) return invalid(`item.sku must be at most ${MAX_SKU_LENGTH} characters.`);
    const sku = cleanText(body.item.sku, MAX_SKU_LENGTH);
    const quantity = body.item.quantity;
    if (typeof quantity === 'number' && Number.isFinite(quantity) && Math.abs(quantity) > MAX_QUANTITY) {
      return invalid(`item.quantity exceeds the supported maximum of ${MAX_QUANTITY}.`);
    }
    value.item = { sku, quantity };
  } else if (body.action === 'updateConfig') {
    if (!isPlainObject(body.config)) return invalid('config must be an object containing maxWeightKg and/or maxBudget and/or contextNote.');
    const config = {};
    for (const [field, max] of [['maxWeightKg', MAX_WEIGHT_KG], ['maxBudget', MAX_BUDGET]]) {
      if (!Object.prototype.hasOwnProperty.call(body.config, field)) continue;
      const fieldValue = body.config[field];
      if (typeof fieldValue === 'number' && Number.isFinite(fieldValue) && Math.abs(fieldValue) > max) {
        return invalid(`${field} exceeds the supported maximum of ${max}.`);
      }
      config[field] = fieldValue;
    }
    if (Object.prototype.hasOwnProperty.call(body.config, 'contextNote')) {
      if (typeof body.config.contextNote !== 'string') return invalid('contextNote must be a string.');
      config.contextNote = cleanText(body.config.contextNote, MAX_CONTEXT_LENGTH);
    }
    value.config = config;
  } else if (body.action === 'quickScan') {
    if (!Array.isArray(body.items)) return invalid('quickScan requires an items array of { sku, quantity } entries.');
    if (body.items.length > MAX_STATE_ITEMS) return invalid(`quickScan accepts at most ${MAX_STATE_ITEMS} item entries.`);
    const lines = validateState({ items: body.items });
    if (!lines.ok) return lines;
    value.items = lines.value.items;
  }
  return { ok: true, value };
}

/**
 * Validate and copy the analyze request without trusting client metrics, alerts, or extra state properties.
 * @param {unknown} body Parsed request body.
 * @returns {{ok:boolean,error?:string,value?:object}} Validated request envelope.
 */
function validateAnalyzeRequest(body) {
  if (!isPlainObject(body)) return invalid('Request body must be a JSON object.');
  if (!isPlainObject(body.state)) return invalid('state must be an object.');
  if (!isPlainObject(body.metrics)) return invalid('metrics must be an object.');
  if (!Array.isArray(body.alerts)) return invalid('alerts must be an array.');
  if (body.alerts.length > MAX_STATE_ITEMS) return invalid(`alerts must contain at most ${MAX_STATE_ITEMS} entries.`);
  const state = validateState(body.state);
  if (!state.ok) return state;
  if (body.contextNote !== undefined && typeof body.contextNote !== 'string') return invalid('contextNote must be a string.');
  const contextNote = cleanText(body.contextNote === undefined ? state.value.contextNote || '' : body.contextNote, MAX_CONTEXT_LENGTH);
  state.value.contextNote = contextNote;
  return { ok: true, value: { state: state.value, metrics: {}, alerts: [], contextNote } };
}

/**
 * Create a bounded sliding-window rate-limit middleware.
 * @param {{windowMs?:number,max?:number,maxKeys?:number,now?:()=>number}} options Configuration and injectable clock.
 * @returns {Function} Express middleware with stop(), prune(), and entries inspection helpers.
 */
function createRateLimiter({ windowMs = RATE_WINDOW_MS, max = RATE_MAX, maxKeys = RATE_MAX_KEYS, now = Date.now } = {}) {
  if (!Number.isFinite(windowMs) || windowMs < 1 || !Number.isFinite(max) || max < 1 || !Number.isFinite(maxKeys) || maxKeys < 1 || typeof now !== 'function') {
    throw new TypeError('Rate limiter requires positive windowMs, max, maxKeys, and a clock function.');
  }
  const entries = new Map();
  function prune() {
    const currentTime = now();
    for (const [key, entry] of entries) {
      if (currentTime - entry.lastSeen > 2 * windowMs) entries.delete(key);
    }
  }
  const pruneTimer = setInterval(prune, RATE_PRUNE_INTERVAL_MS);
  pruneTimer.unref?.();
  /**
   * Apply the sliding-window estimate to one request.
   * @param {import('express').Request} req Incoming request.
   * @param {import('express').Response} res Outgoing response.
   * @param {Function} next Continue if allowed.
   * @returns {*} Next middleware result or a 429 response.
   */
  function limiter(req, res, next) {
    const time = now();
    const rawKey = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = String(rawKey).slice(0, 128);
    let entry = entries.get(key);
    if (entry) entries.delete(key);
    else if (entries.size >= maxKeys) entries.delete(entries.keys().next().value);
    if (!entry) entry = { windowStart: time, current: 0, previous: 0, lastSeen: time };
    let elapsed = time - entry.windowStart;
    if (elapsed < 0 || elapsed >= 2 * windowMs) {
      entry.windowStart = time;
      entry.current = 0;
      entry.previous = 0;
      elapsed = 0;
    } else if (elapsed >= windowMs) {
      entry.previous = entry.current;
      entry.current = 0;
      entry.windowStart += windowMs;
      elapsed = time - entry.windowStart;
    }
    entry.lastSeen = time;
    const estimate = entry.previous * (1 - elapsed / windowMs) + entry.current;
    entries.set(key, entry);
    const resetSeconds = Math.max(0, Math.ceil((windowMs - elapsed) / 1000));
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, Math.floor(max - estimate - 1))));
    res.setHeader('RateLimit-Reset', String(resetSeconds));
    if (estimate >= max) {
      const retryAfterSeconds = Math.max(1, resetSeconds);
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({ ok: false, error: 'Too many requests. Please retry shortly.', retryAfterSeconds });
    }
    entry.current += 1;
    res.setHeader('RateLimit-Remaining', String(Math.max(0, Math.floor(max - estimate - 1))));
    return next();
  }
  limiter.stop = () => clearInterval(pruneTimer);
  limiter.prune = prune;
  limiter.entries = entries;
  return limiter;
}

/**
 * Apply baseline browser security headers to every response.
 * @param {import('express').Request} req Incoming request.
 * @param {import('express').Response} res Outgoing response.
 * @param {Function} next Continue middleware chain.
 * @returns {void}
 */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  // The protected ST_CAM_FIX block contains the inline camera-bar initializer; keep its inline script/style functional.
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
}

/**
 * Return a JSON error envelope.
 * @param {import('express').Response} res Outgoing response.
 * @param {string} message Safe error text.
 * @param {number} [status=400] HTTP status.
 * @returns {import('express').Response} Sent response.
 */
function sendError(res, message, status = 400) {
  return res.status(status).json({ ok: false, error: message });
}

/**
 * Validate an evaluation request, run the stateless trolley engine, and preserve the response contract.
 * @param {import('express').Request} req Incoming JSON request.
 * @param {import('express').Response} res Outgoing response.
 * @returns {import('express').Response} Evaluation response.
 */
function evaluateRoute(req, res) {
  const checked = validateEvaluateRequest(req.body);
  if (!checked.ok) return sendError(res, checked.error);
  const body = checked.value;
  let config = { ...DEFAULT_CONFIG };
  let items = [];
  if (body.action !== 'reset' && body.state !== undefined) {
    const state = body.state;
    if (state.maxWeightKg !== undefined) config.maxWeightKg = state.maxWeightKg;
    if (state.maxBudget !== undefined) config.maxBudget = state.maxBudget;
    if (state.contextNote !== undefined) config.contextNote = state.contextNote;
    if (state.items !== undefined) items = state.items;
  }
  if (body.action === 'reset') {
    config = { ...DEFAULT_CONFIG };
    items = [];
  } else if (body.action === 'updateConfig') {
    for (const key of ['maxWeightKg', 'maxBudget', 'contextNote']) {
      if (Object.prototype.hasOwnProperty.call(body.config, key)) config[key] = body.config[key];
    }
  } else if (body.action === 'add' || body.action === 'remove') {
    const change = body.item;
    if (!CATALOG.some(product => product.sku === change.sku.trim())) return sendError(res, `Unknown SKU: ${change.sku}.`);
    if (typeof change.quantity !== 'number' || !Number.isFinite(change.quantity) || change.quantity <= 0) {
      return sendError(res, 'item.quantity must be a positive finite number.');
    }
    const sku = change.sku.trim();
    const existing = items.find(line => line.sku === sku);
    if (body.action === 'add') {
      if (existing) existing.quantity += change.quantity;
      else items.push({ sku, quantity: change.quantity });
    } else {
      if (!existing) return sendError(res, `SKU is not present in trolley: ${sku}.`);
      const remaining = existing.quantity - change.quantity;
      if (remaining < 0) return sendError(res, `Cannot remove ${change.quantity}; only ${existing.quantity} of ${sku} are in the trolley.`);
      if (remaining === 0) items = items.filter(line => line.sku !== sku);
      else existing.quantity = remaining;
    }
  } else if (body.action === 'quickScan') {
    items = body.items;
  }
  const result = validateAndCalculate({
    maxWeightKg: config.maxWeightKg,
    maxBudget: config.maxBudget,
    contextNote: config.contextNote,
    items
  });
  if (!result.ok) return sendError(res, result.error);
  const state = { maxWeightKg: config.maxWeightKg, maxBudget: config.maxBudget, contextNote: config.contextNote, items: result.items };
  return res.json({ ok: true, state, metrics: result.metrics, alerts: result.alerts });
}

/**
 * Return the service health response.
 * @param {import('express').Request} _req Incoming request.
 * @param {import('express').Response} res Outgoing response.
 * @returns {import('express').Response} Health response.
 */
function healthRoute(_req, res) {
  return res.json({ ok: true, status: 'healthy' });
}

/**
 * Return the immutable industrial catalog.
 * @param {import('express').Request} _req Incoming request.
 * @param {import('express').Response} res Outgoing response.
 * @returns {import('express').Response} Catalog response.
 */
function catalogRoute(_req, res) {
  return res.json({ ok: true, catalog: CATALOG });
}

/**
 * Build a deterministic operational recommendation from server-recalculated state.
 * @param {object} state Validated trolley state.
 * @param {object} metrics Server-calculated metrics.
 * @param {Array<object>} alerts Server-calculated alerts.
 * @returns {string} Plain-text recommendation.
 */
function deterministicRecommendation(state, metrics, alerts) {
  const lines = Array.isArray(state.items) ? state.items : [];
  const catalogBySku = new Map(CATALOG.map(product => [product.sku, product]));
  const heaviest = lines.map(line => ({ ...catalogBySku.get(line.sku), quantity: line.quantity }))
    .filter(item => item.name).sort((a, b) => b.unitWeightKg - a.unitWeightKg)[0];
  const context = state.contextNote || '';
  const note = context ? ` Context: ${context.slice(0, MAX_CONTEXT_LENGTH)}.` : '';
  const lead = metrics.status === 'LIMIT_EXCEEDED'
    ? `Hold dispatch and remove or reallocate items; ${metrics.remainingWeightKg < 0 ? `${Math.abs(metrics.remainingWeightKg)} kg over the weight limit` : ''}${metrics.remainingWeightKg < 0 && metrics.remainingBudget < 0 ? ' and ' : ''}${metrics.remainingBudget < 0 ? `${Math.abs(metrics.remainingBudget)} over budget` : ''}.`
    : metrics.status === 'NEAR_LIMIT'
      ? `Proceed cautiously: ${metrics.remainingWeightKg} kg and ${metrics.remainingBudget} budget remain; confirm the next pick fits.`
      : `Trolley is within configured limits with ${metrics.remainingWeightKg} kg and ${metrics.remainingBudget} budget remaining.`;
  const itemText = heaviest ? ` Heaviest selected SKU: ${heaviest.name} (${heaviest.unitWeightKg} kg each, quantity ${heaviest.quantity}).` : ' No items are currently selected.';
  const alertText = alerts.length ? ` Active alerts: ${alerts.map(alert => alert.message).join(' ')}` : ' No active rule alerts.';
  return `${lead}${itemText}${alertText}${note}`;
}

/**
 * Request an optional external recommendation with an 8-second timeout and bounded output.
 * @param {object} state Validated trolley state.
 * @param {object} metrics Server-calculated metrics.
 * @param {Array<object>} alerts Server-calculated alerts.
 * @returns {Promise<string|null>} Recommendation text, or null when no provider is configured.
 */
async function externalRecommendation(state, metrics, alerts) {
  const prompt = `Give a concise 2-3 sentence operational recommendation for this industrial trolley. Consider limits, remaining weight and budget, heaviest selected item, active alerts, and context. State: ${JSON.stringify(state)} Metrics: ${JSON.stringify(metrics)} Alerts: ${JSON.stringify(alerts)} Context: ${state.contextNote || ''}`;
  let response;
  if (process.env.GEMINI_API_KEY) {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 180 } }), signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('Gemini recommendation request failed.');
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
    return text ? text.slice(0, MAX_RECOMMENDATION_LENGTH) : null;
  }
  if (process.env.OPENAI_API_KEY) {
    response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.2, max_tokens: 180 }), signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('OpenAI recommendation request failed.');
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? text.slice(0, MAX_RECOMMENDATION_LENGTH) : null;
  }
  return null;
}

/**
 * Validate trolley state, discard all client-computed metrics, and return an operational recommendation.
 * @param {import('express').Request} req Incoming JSON request.
 * @param {import('express').Response} res Outgoing response.
 * @returns {Promise<import('express').Response>} Recommendation response.
 */
async function analyzeRoute(req, res) {
  const validated = validateAnalyzeRequest(req.body);
  if (!validated.ok) return sendError(res, validated.error);
  const { state } = validated.value;
  const checked = validateAndCalculate({
    maxWeightKg: state.maxWeightKg,
    maxBudget: state.maxBudget,
    contextNote: state.contextNote,
    items: state.items
  });
  if (!checked.ok) return sendError(res, `Invalid state: ${checked.error}`);
  let recommendation = null;
  let source = 'fallback';
  try {
    recommendation = await externalRecommendation(state, checked.metrics, checked.alerts);
    if (recommendation) source = process.env.GEMINI_API_KEY ? 'gemini' : 'openai';
  } catch (_error) {
    recommendation = null;
  }
  if (!recommendation) recommendation = deterministicRecommendation(state, checked.metrics, checked.alerts);
  return res.json({ ok: true, recommendation, source });
}

/**
 * Return a JSON 404 for unknown API paths or a JSON 405 with Allow for known paths.
 * @param {import('express').Request} req Incoming request.
 * @param {import('express').Response} res Outgoing response.
 * @returns {import('express').Response} Method or route error response.
 */
function apiMethodGuard(req, res) {
  const routePath = req.path.replace(/\/+$/, '') || '/';
  const allowed = API_METHODS[routePath];
  if (allowed) {
    res.setHeader('Allow', allowed);
    return sendError(res, `Method ${req.method} is not allowed for this API path.`, 405);
  }
  return sendError(res, 'API route not found.', 404);
}

/**
 * Map body-parser and unexpected errors to a safe JSON envelope.
 * @param {Error & {type?:string,status?:number,statusCode?:number}} err Middleware error.
 * @param {import('express').Request} req Incoming request.
 * @param {import('express').Response} res Outgoing response.
 * @param {Function} next Continue if headers have already been sent.
 * @returns {void}
 */
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.parse.failed') return sendError(res, 'Invalid JSON body', 400);
  if (err?.type === 'entity.too.large') return sendError(res, 'Request body too large (max 16 KB)', 413);
  const status = Number(err?.status || err?.statusCode);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return sendError(res, status === 413 ? 'Request body too large (max 16 KB)' : 'Invalid request.', status);
  }
  log('error', 'Request failed with an internal server error.');
  return sendError(res, 'Internal server error', 500);
}

/**
 * Mark API responses as non-cacheable before parsing and route handling.
 * @param {import('express').Request} req Incoming request.
 * @param {import('express').Response} res Outgoing response.
 * @param {Function} next Continue middleware chain.
 * @returns {void}
 */
function apiCachePolicy(req, res, next) {
  if (req.originalUrl === '/api' || req.originalUrl.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

/**
 * Select cache policy for one file served from public/.
 * @param {import('express').Response} res Outgoing response.
 * @param {string} filePath Resolved static file path.
 * @returns {void}
 */
function setStaticCacheHeaders(res, filePath) {
  if (path.basename(filePath).toLowerCase() === 'index.html') res.setHeader('Cache-Control', 'no-cache');
  else res.setHeader('Cache-Control', 'public, max-age=3600');
}

/**
 * Construct an isolated Express application with optional API rate limiting.
 * @param {{rateLimit?:{enabled?:boolean,windowMs?:number,max?:number,maxKeys?:number}}} [options] App configuration.
 * @returns {import('express').Express} Configured Express application.
 */
function createApp(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(apiCachePolicy);
  const enabled = options.rateLimit?.enabled ?? process.env.NODE_ENV !== 'test';
  const rateLimiter = enabled ? createRateLimiter(options.rateLimit) : null;
  if (rateLimiter) app.use('/api', rateLimiter);
  app.use(express.json({ limit: BODY_LIMIT }));
  app.get('/api/health', healthRoute);
  app.get('/api/catalog', catalogRoute);
  app.post('/api/trolley/evaluate', evaluateRoute);
  app.post('/api/trolley/analyze', analyzeRoute);
  app.use('/api', apiMethodGuard);
  app.use(express.static(PUBLIC_DIR, {
    dotfiles: 'ignore',
    etag: true,
    fallthrough: true,
    setHeaders: setStaticCacheHeaders
  }));
  app.use(errorHandler);
  app.locals.rateLimiter = rateLimiter;
  return app;
}

const app = createApp();

/**
 * Start the default Express application and configure HTTP server timeouts.
 * @param {number} [port=PORT] TCP port.
 * @returns {import('node:http').Server} Listening HTTP server.
 */
function startServer(port = PORT) {
  const selectedPort = Number(port);
  if (!Number.isInteger(selectedPort) || selectedPort < 0 || selectedPort > 65_535) throw new RangeError('port must be an integer between 0 and 65535.');
  const server = app.listen(selectedPort, () => log('info', `API listening on port ${selectedPort}.`));
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  server.once('close', () => app.locals.rateLimiter?.stop());
  return server;
}

if (require.main === module) {
  const server = startServer(PORT);
  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    log('info', `Received ${signal}; closing server.`);
    const forcedExit = setTimeout(() => process.exit(0), SHUTDOWN_TIMEOUT_MS);
    forcedExit.unref?.();
    server.close(() => {
      clearTimeout(forcedExit);
      process.exit(0);
    });
    server.closeIdleConnections?.();
  }
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { app, createApp, startServer, createRateLimiter, securityHeaders, validateEvaluateRequest, validateAnalyzeRequest };