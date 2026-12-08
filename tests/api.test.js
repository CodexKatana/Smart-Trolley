process.env.NODE_ENV = 'test';
delete process.env.GEMINI_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.OPENAI_MODEL;

const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { app, createApp, createRateLimiter } = require('../server');

const EMPTY = { maxWeightKg: 100, maxBudget: 1000, contextNote: '', items: [] };
let server;
let baseUrl;

async function listen(expressApp) {
  const instance = expressApp.listen(0);
  await once(instance, 'listening');
  return { server: instance, url: `http://127.0.0.1:${instance.address().port}` };
}

async function closeServer(instance) {
  if (!instance || !instance.listening) return;
  instance.closeAllConnections?.();
  instance.closeIdleConnections?.();
  await new Promise((resolve, reject) => instance.close(error => error ? reject(error) : resolve()));
}

async function request(method, pathname, body, rawBody) {
  const response = await fetch(baseUrl + pathname, {
    method,
    headers: body !== undefined || rawBody !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { response, text, json };
}

function assertSecurityHeaders(response) {
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.match(response.headers.get('permissions-policy') || '', /camera=\(self\)/);
  assert.match(response.headers.get('permissions-policy') || '', /microphone=\(\)/);
  assert.match(response.headers.get('permissions-policy') || '', /geolocation=\(\)/);
  const csp = response.headers.get('content-security-policy') || '';
  for (const directive of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'"]) assert.ok(csp.includes(directive));
  const scripts = csp.split(';').map(value => value.trim()).find(value => value.startsWith('script-src ')) || '';
  assert.ok(scripts.includes("'self'"));
  assert.doesNotMatch(scripts, /unsafe-(?:inline|eval)/);
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
}

describe('Smart-Trolley Express API security and response contract', () => {
  before(async () => {
    const listening = await listen(app);
    server = listening.server;
    baseUrl = listening.url;
  });

  after(async () => closeServer(server));

  it('GET /api/health returns the healthy contract', async () => {
    const { response, json } = await request('GET', '/api/health');
    assert.equal(response.status, 200);
    assert.deepEqual(json, { ok: true, status: 'healthy' });
  });

  it('sets security headers on health, root, a static file, JSON 404, and parser errors', async () => {
    for (const [method, url, raw] of [
      ['GET', '/api/health'], ['GET', '/'], ['GET', '/styles.css?v=12'],
      ['GET', '/api/missing'], ['POST', '/api/trolley/evaluate', '{invalid']
    ]) {
      const response = await fetch(baseUrl + url, {
        method,
        headers: raw === undefined ? {} : { 'Content-Type': 'application/json' },
        body: raw
      });
      assertSecurityHeaders(response);
    }
  });

  it('does not advertise CORS or HSTS on a plain local HTTP request', async () => {
    const { response } = await request('GET', '/api/health');
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.equal(response.headers.get('strict-transport-security'), null);
  });

  it('sets no-store on API responses including a JSON 404', async () => {
    assert.equal((await request('GET', '/api/health')).response.headers.get('cache-control'), 'no-store');
    assert.equal((await request('GET', '/api/missing')).response.headers.get('cache-control'), 'no-store');
  });

  it('sets no-cache on index and one-hour public caching on the stylesheet', async () => {
    assert.equal((await request('GET', '/')).response.headers.get('cache-control'), 'no-cache');
    assert.equal((await request('GET', '/styles.css?v=13')).response.headers.get('cache-control'), 'public, max-age=3600');
  });

  it('serves frontend modules as JavaScript without a stale cache lifetime', async () => {
    const { response, text } = await request('GET', '/js/main.js?v=13');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /javascript/i);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.match(text, /initialize\(\)/);
  });

  it('GET /api/catalog returns ten products with the documented fields', async () => {
    const { response, json } = await request('GET', '/api/catalog');
    assert.equal(response.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.catalog.length, 10);
    for (const item of json.catalog) for (const field of ['sku', 'name', 'category', 'unitWeightKg', 'unitCost', 'hazardClass']) assert.ok(Object.hasOwn(item, field));
  });

  it('POST add returns exactly the established evaluation envelope', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'add', state: EMPTY, item: { sku: 'BRG-6205', quantity: 1 } });
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(json).sort(), ['alerts', 'metrics', 'ok', 'state']);
    assert.equal(json.metrics.totalCost, 18.5);
  });

  it('POST add increments an existing line quantity', async () => {
    const { json } = await request('POST', '/api/trolley/evaluate', { action: 'add', state: { ...EMPTY, items: [{ sku: 'BRG-6205', quantity: 1 }] }, item: { sku: 'BRG-6205', quantity: 1 } });
    assert.equal(json.state.items[0].quantity, 2);
  });

  it('POST remove decrements and then removes a trolley line', async () => {
    const one = await request('POST', '/api/trolley/evaluate', { action: 'remove', state: { ...EMPTY, items: [{ sku: 'BRG-6205', quantity: 2 }] }, item: { sku: 'BRG-6205', quantity: 1 } });
    assert.equal(one.json.state.items[0].quantity, 1);
    const none = await request('POST', '/api/trolley/evaluate', { action: 'remove', state: one.json.state, item: { sku: 'BRG-6205', quantity: 1 } });
    assert.deepEqual(none.json.state.items, []);
  });

  it('rejects removal of an SKU that is not present', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'remove', state: EMPTY, item: { sku: 'BRG-6205', quantity: 1 } });
    assert.equal(response.status, 400);
    assert.match(json.error, /SKU is not present/);
  });

  it('POST updateConfig re-evaluates existing items and preserves its response shape', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'updateConfig', state: { ...EMPTY, items: [{ sku: 'MTR-075', quantity: 1 }] }, config: { maxWeightKg: 10, maxBudget: 1000, contextNote: 'Tight limit' }, shiftLabel: 'Shift C' });
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(json).sort(), ['alerts', 'metrics', 'ok', 'state']);
    assert.equal(json.metrics.status, 'LIMIT_EXCEEDED');
    assert.ok(json.alerts.some(alert => alert.code === 'OVERWEIGHT'));
    assert.equal(Object.hasOwn(json.state, 'shiftLabel'), false);
  });

  it('POST reset is safe and returns default empty state', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'reset', state: { items: [{ sku: 'BRG-6205', quantity: 1 }] } });
    assert.equal(response.status, 200);
    assert.deepEqual(json.state, EMPTY);
    assert.equal(json.metrics.totalCost, 0);
  });

  it('POST quickScan evaluates catalog lines and preserves the response shape', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'quickScan', state: EMPTY, items: [{ sku: 'BRG-6205', quantity: 2 }] });
    assert.equal(response.status, 200);
    assert.deepEqual(Object.keys(json).sort(), ['alerts', 'metrics', 'ok', 'state']);
    assert.equal(json.metrics.totalItems, 2);
  });

  it('returns clean JSON for syntactically invalid JSON without stack details', async () => {
    const { response, text, json } = await request('POST', '/api/trolley/evaluate', undefined, '{invalid');
    assert.equal(response.status, 400);
    assert.deepEqual(json, { ok: false, error: 'Invalid JSON body' });
    assert.doesNotMatch(text, /stack|at |node_modules|\.js:/i);
  });

  it('returns 413 and a clean JSON message for a body larger than 16 KB', async () => {
    const { response, json, text } = await request('POST', '/api/trolley/evaluate', undefined, JSON.stringify({ action: 'reset', data: 'x'.repeat(17_000) }));
    assert.equal(response.status, 413);
    assert.deepEqual(json, { ok: false, error: 'Request body too large (max 16 KB)' });
    assert.doesNotMatch(text, /stack|node_modules|\.js:/i);
  });

  it('rejects JSON arrays as request envelopes', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', undefined, '[]');
    assert.equal(response.status, 400);
    assert.match(json.error, /JSON object/);
  });

  it('rejects JSON strings as request envelopes', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', undefined, '"not an object"');
    assert.equal(response.status, 400);
    assert.ok(json.error === 'Invalid JSON body' || /JSON object/.test(json.error));
  });

  it('rejects JSON null as a request envelope', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', undefined, 'null');
    assert.equal(response.status, 400);
    assert.ok(json.error === 'Invalid JSON body' || /JSON object/.test(json.error));
  });

  it('rejects an unsupported evaluate action', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'drop' });
    assert.equal(response.status, 400);
    assert.match(json.error, /action must be one of/);
  });

  it('rejects an object where a SKU string is required', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'add', state: EMPTY, item: { sku: {}, quantity: 1 } });
    assert.equal(response.status, 400);
    assert.match(json.error, /item\.sku must be a non-empty string/);
  });

  it('rejects an SKU longer than 64 characters', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'add', state: EMPTY, item: { sku: 'X'.repeat(65), quantity: 1 } });
    assert.equal(response.status, 400);
    assert.match(json.error, /at most 64 characters/);
  });

  it('keeps unknown-SKU rejection safe and clean', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'add', state: EMPTY, item: { sku: 'UNKNOWN', quantity: 1 } });
    assert.equal(response.status, 400);
    assert.equal(json.error, 'Unknown SKU: UNKNOWN.');
  });

  it('keeps the existing zero and negative quantity rejection envelope', async () => {
    for (const quantity of [0, -1]) {
      const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'add', state: EMPTY, item: { sku: 'BRG-6205', quantity } });
      assert.equal(response.status, 400);
      assert.equal(json.error, 'item.quantity must be a positive finite number.');
    }
  });

  it('continues to accept a positive fractional quantity as the engine does', async () => {
    const { response, json } = await request('POST', '/api/trolley/evaluate', { action: 'add', state: EMPTY, item: { sku: 'BRG-6205', quantity: 1.5 } });
    assert.equal(response.status, 200);
    assert.equal(json.metrics.totalItems, 1.5);
  });

  it('ignores prototype-like extra keys and does not pollute Object.prototype', async () => {
    const raw = '{"action":"add","state":{"maxWeightKg":100,"maxBudget":1000,"contextNote":"","items":[],"__proto__":{"polluted":true}},"item":{"sku":"BRG-6205","quantity":1,"constructor":{"polluted":true}}}';
    const { response, json } = await request('POST', '/api/trolley/evaluate', undefined, raw);
    assert.equal(response.status, 200);
    assert.equal(json.ok, true);
    assert.equal(({}).polluted, undefined);
  });

  it('returns a JSON 404 for an unknown API path', async () => {
    const { response, json } = await request('GET', '/api/does-not-exist');
    assert.equal(response.status, 404);
    assert.deepEqual(json, { ok: false, error: 'API route not found.' });
  });

  it('returns 405 with Allow for GET on the evaluate route', async () => {
    const { response, json } = await request('GET', '/api/trolley/evaluate');
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
    assert.equal(json.ok, false);
  });

  it('returns 405 with Allow for POST on the health route', async () => {
    const { response, json } = await request('POST', '/api/health', {});
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET');
    assert.equal(json.ok, false);
  });

  it('returns deterministic non-empty fallback advice without API keys', async () => {
    const body = { state: EMPTY, metrics: { totalCost: 999_999 }, alerts: [{ code: 'fake' }], contextNote: 'Routine shift' };
    const first = await request('POST', '/api/trolley/analyze', body);
    const second = await request('POST', '/api/trolley/analyze', body);
    assert.equal(first.response.status, 200);
    assert.equal(first.json.source, 'fallback');
    assert.ok(first.json.recommendation.length > 20);
    assert.deepEqual(first.json, second.json);
    assert.match(first.json.recommendation, /100 kg and 1000 budget remaining/);
  });

  it('bounds analyze context notes to 500 characters', async () => {
    const { response, json } = await request('POST', '/api/trolley/analyze', { state: { ...EMPTY, contextNote: 'A'.repeat(700) }, metrics: {}, alerts: [], contextNote: 'B'.repeat(700) });
    assert.equal(response.status, 200);
    assert.ok(json.recommendation.includes('B'.repeat(500)));
    assert.equal(json.recommendation.includes('B'.repeat(501)), false);
  });

  it('rejects analyze requests missing the required alerts array', async () => {
    const { response, json } = await request('POST', '/api/trolley/analyze', { state: EMPTY, metrics: {} });
    assert.equal(response.status, 400);
    assert.equal(json.error, 'alerts must be an array.');
  });
});

describe('Smart-Trolley rate limiter', () => {
  it('applies the configured request limit and Retry-After header to the API', async () => {
    const limitedApp = createApp({ rateLimit: { enabled: true, windowMs: 60_000, max: 3 } });
    const listening = await listen(limitedApp);
    try {
      const statuses = [];
      let last;
      for (let index = 0; index < 4; index += 1) {
        last = await fetch(listening.url + '/api/health');
        statuses.push(last.status);
      }
      assert.deepEqual(statuses, [200, 200, 200, 429]);
      assert.ok(Number(last.headers.get('retry-after')) >= 1);
      assert.deepEqual(await last.json(), { ok: false, error: 'Too many requests. Please retry shortly.', retryAfterSeconds: Number(last.headers.get('retry-after')) });
    } finally {
      await closeServer(listening.server);
      limitedApp.locals.rateLimiter.stop();
    }
  });

  it('blocks at max, recovers after a full window, and prunes stale keys with an injected clock', () => {
    let time = 100;
    const limiter = createRateLimiter({ windowMs: 1000, max: 2, maxKeys: 2, now: () => time });
    function hit(key) {
      const result = { headers: {}, next: false, statusCode: 200 };
      const response = {
        setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
        status(code) { result.statusCode = code; return this; },
        json(body) { result.body = body; return this; }
      };
      limiter({ ip: key, socket: { remoteAddress: key } }, response, () => { result.next = true; });
      return result;
    }
    try {
      assert.equal(hit('one').next, true);
      assert.equal(hit('one').next, true);
      assert.equal(hit('one').statusCode, 429);
      time += 2000;
      assert.equal(hit('one').next, true);
      hit('two');
      time += 1;
      hit('one');
      hit('three');
      assert.equal(limiter.entries.size, 2);
      assert.equal(limiter.entries.has('two'), false);
      time += 2001;
      limiter.prune();
      assert.equal(limiter.entries.size, 0);
    } finally { limiter.stop(); }
  });
});

describe('Smart-Trolley process deployment parity', () => {
  it('starts the server as the main module on a host-provided port and shuts down cleanly', async () => {
    const probe = http.createServer();
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const root = path.resolve(__dirname, '..');
    const child = spawn(process.execPath, ['server.js'], {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'production', PORT: String(port), GEMINI_API_KEY: '', OPENAI_API_KEY: '' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 7000
    });
    try {
      await once(child, 'spawn');
      const started = await Promise.race([
        once(child.stdout, 'data').then(() => true),
        once(child, 'exit').then(() => false)
      ]);
      assert.equal(started, true, 'server child should report listening before it exits');
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true, status: 'healthy' });
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
    }
    assert.ok(child.exitCode !== null || child.signalCode !== null);
  });

  it('importing server.js alone exits by itself without binding a port', async () => {
    const root = path.resolve(__dirname, '..');
    const started = Date.now();
    const child = spawn(process.execPath, ['-e', "require('./server.js')"], {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'test', PORT: '0', GEMINI_API_KEY: '', OPENAI_API_KEY: '' },
      windowsHide: true,
      stdio: 'ignore',
      timeout: 5000
    });
    const [code, signal] = await once(child, 'exit');
    assert.equal(code, 0);
    assert.equal(signal, null);
    assert.ok(Date.now() - started < 5000);
  });
});
