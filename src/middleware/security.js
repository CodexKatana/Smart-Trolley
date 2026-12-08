'use strict';

const path = require('node:path');
const { API_METHODS, RATE_MAX, RATE_MAX_KEYS, RATE_PRUNE_INTERVAL_MS, RATE_WINDOW_MS } = require('../config');

/** Write a bounded operational log message without request data. @param {'info'|'error'} level Severity. @param {string} message Safe message. @returns {void} Nothing. */
function log(level, message) {
  if (process.env.NODE_ENV === 'test') return;
  const safeMessage = String(message).slice(0, 300);
  if (level === 'error') console.error(`[Smart-Trolley] ${safeMessage}`);
  else console.log(`[Smart-Trolley] ${safeMessage}`);
}

/** Remove expired rate-limit entries. @param {Map} entries Client records. @param {number} windowMs Window duration. @param {Function} now Clock. @returns {void} Nothing. */
function pruneEntries(entries, windowMs, now) {
  const time = now();
  for (const [key, entry] of entries) if (time - entry.lastSeen > 2 * windowMs) entries.delete(key);
}

/** Advance a client's sliding-window counters. @param {object} entry Client record. @param {number} time Current time. @param {number} windowMs Window duration. @returns {number} Elapsed current window time. */
function advanceEntry(entry, time, windowMs) {
  let elapsed = time - entry.windowStart;
  if (elapsed < 0 || elapsed >= 2 * windowMs) Object.assign(entry, { windowStart: time, current: 0, previous: 0, lastSeen: time }), elapsed = 0;
  else if (elapsed >= windowMs) { entry.previous = entry.current; entry.current = 0; entry.windowStart += windowMs; elapsed = time - entry.windowStart; }
  entry.lastSeen = time;
  return elapsed;
}

/** Create bounded sliding-window API rate limiting. @param {{windowMs?:number,max?:number,maxKeys?:number,now?:Function}} [options] Limits. @returns {Function} Express middleware with inspection helpers. */
function createRateLimiter({ windowMs = RATE_WINDOW_MS, max = RATE_MAX, maxKeys = RATE_MAX_KEYS, now = Date.now } = {}) {
  if (![windowMs, max, maxKeys].every(value => Number.isFinite(value) && value >= 1) || typeof now !== 'function') throw new TypeError('Rate limiter requires positive windowMs, max, maxKeys, and a clock function.');
  const entries = new Map();
  const prune = () => pruneEntries(entries, windowMs, now);
  const timer = setInterval(prune, RATE_PRUNE_INTERVAL_MS);
  timer.unref?.();
  const limiter = (req, res, next) => limitRequest(req, res, next, { entries, windowMs, max, maxKeys, now });
  limiter.stop = () => clearInterval(timer);
  limiter.prune = prune;
  limiter.entries = entries;
  return limiter;
}

/** Apply one API request's weighted count. @param {object} req Request. @param {object} res Response. @param {Function} next Next handler. @param {object} settings Limiter state. @returns {*} Next or 429 response. */
function limitRequest(req, res, next, { entries, windowMs, max, maxKeys, now }) {
  const time = now();
  const key = String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 128);
  let entry = entries.get(key);
  if (entry) entries.delete(key);
  else if (entries.size >= maxKeys) entries.delete(entries.keys().next().value);
  if (!entry) entry = { windowStart: time, current: 0, previous: 0, lastSeen: time };
  const elapsed = advanceEntry(entry, time, windowMs);
  const estimate = entry.previous * (1 - elapsed / windowMs) + entry.current;
  entries.set(key, entry);
  const resetSeconds = Math.max(0, Math.ceil((windowMs - elapsed) / 1000));
  setRateHeaders(res, max, estimate, resetSeconds);
  if (estimate >= max) return tooMany(res, resetSeconds);
  entry.current += 1;
  return next();
}

/** Set standard rate-limit headers. @param {object} res Response. @param {number} max Maximum. @param {number} estimate Weighted count. @param {number} resetSeconds Reset time. @returns {void} Nothing. */
function setRateHeaders(res, max, estimate, resetSeconds) {
  res.setHeader('RateLimit-Limit', String(max));
  res.setHeader('RateLimit-Remaining', String(Math.max(0, Math.floor(max - estimate - 1))));
  res.setHeader('RateLimit-Reset', String(resetSeconds));
}

/** Return the established rate-limit error envelope. @param {object} res Response. @param {number} resetSeconds Reset time. @returns {*} 429 response. */
function tooMany(res, resetSeconds) {
  const retryAfterSeconds = Math.max(1, resetSeconds);
  res.setHeader('Retry-After', String(retryAfterSeconds));
  return res.status(429).json({ ok: false, error: 'Too many requests. Please retry shortly.', retryAfterSeconds });
}

/** Set the established security headers with a strict script policy. @param {object} req Request. @param {object} res Response. @param {Function} next Next middleware. @returns {void} Nothing. */
function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
}

/** Send the established JSON error shape. @param {object} res Response. @param {string} message Client message. @param {number} [status=400] HTTP status. @returns {*} JSON response. */
function sendError(res, message, status = 400) { return res.status(status).json({ ok: false, error: message }); }

/** Return JSON 404 or 405 for unknown API routes. @param {object} req Request. @param {object} res Response. @returns {*} JSON error response. */
function apiMethodGuard(req, res) {
  const routePath = req.path.replace(/\/+$/, '') || '/';
  const allowed = API_METHODS[routePath];
  if (allowed) { res.setHeader('Allow', allowed); return sendError(res, `Method ${req.method} is not allowed for this API path.`, 405); }
  return sendError(res, 'API route not found.', 404);
}

/** Convert parser and unexpected failures to safe JSON. @param {Error} error Middleware error. @param {object} req Request. @param {object} res Response. @param {Function} next Next handler. @returns {*} Error response or next. */
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error?.type === 'entity.parse.failed') return sendError(res, 'Invalid JSON body', 400);
  if (error?.type === 'entity.too.large') return sendError(res, 'Request body too large (max 16 KB)', 413);
  const status = Number(error?.status || error?.statusCode);
  if (Number.isInteger(status) && status >= 400 && status < 500) return sendError(res, status === 413 ? 'Request body too large (max 16 KB)' : 'Invalid request.', status);
  log('error', 'Request failed with an internal server error.');
  return sendError(res, 'Internal server error', 500);
}

/** Disable caching for API routes. @param {object} req Request. @param {object} res Response. @param {Function} next Next handler. @returns {void} Nothing. */
function apiCachePolicy(req, res, next) {
  if (req.originalUrl === '/api' || req.originalUrl.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

/** Apply cache policy to one static file. @param {object} res Response. @param {string} filePath Static path. @returns {void} Nothing. */
function setStaticCacheHeaders(res, filePath) {
  const relative = path.relative(path.resolve(__dirname, '../../public'), filePath).split(path.sep).join('/');
  if (path.basename(filePath).toLowerCase() === 'index.html' || relative.startsWith('js/')) res.setHeader('Cache-Control', 'no-cache');
  else res.setHeader('Cache-Control', 'public, max-age=3600');
}

module.exports = { createRateLimiter, securityHeaders, sendError, apiMethodGuard, errorHandler, apiCachePolicy, setStaticCacheHeaders, log };
