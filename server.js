'use strict';

require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const { CATALOG, validateAndCalculate } = require('./trolleyEngine');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const DEFAULT_CONFIG = Object.freeze({ maxWeightKg: 100, maxBudget: 1000, contextNote: '' });
function validConfig(config) {
  return config && typeof config === 'object' && !Array.isArray(config) &&
    typeof config.maxWeightKg === 'number' && Number.isFinite(config.maxWeightKg) && config.maxWeightKg >= 0 &&
    typeof config.maxBudget === 'number' && Number.isFinite(config.maxBudget) && config.maxBudget >= 0 &&
    typeof config.contextNote === 'string';
}
function makeState(config, items) { return { maxWeightKg: config.maxWeightKg, maxBudget: config.maxBudget, contextNote: config.contextNote, items }; }
function error(res, message, status = 400) { return res.status(status).json({ ok: false, error: message }); }

app.get('/api/health', (_req, res) => res.json({ ok: true, status: 'healthy' }));
app.get('/api/catalog', (_req, res) => res.json({ ok: true, catalog: CATALOG }));

app.post('/api/trolley/evaluate', (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return error(res, 'Request body must be a JSON object.');
  const allowed = new Set(['add', 'remove', 'updateConfig', 'reset', 'quickScan']);
  if (typeof body.action !== 'string' || !allowed.has(body.action)) return error(res, 'action must be one of: add, remove, updateConfig, reset, quickScan.');

  let config = { ...DEFAULT_CONFIG };
  let items = [];
  if (body.action !== 'reset' && body.state !== undefined) {
    const state = body.state;
    if (!state || typeof state !== 'object' || Array.isArray(state)) return error(res, 'state must be an object.');
    if (state.maxWeightKg !== undefined) config.maxWeightKg = state.maxWeightKg;
    if (state.maxBudget !== undefined) config.maxBudget = state.maxBudget;
    if (state.contextNote !== undefined) config.contextNote = state.contextNote;
    if (state.items !== undefined) items = state.items;
    if (!Array.isArray(items)) return error(res, 'state.items must be an array.');
  }
  if (body.action === 'reset') {
    config = { ...DEFAULT_CONFIG };
    items = [];
  } else if (body.action === 'updateConfig') {
    const patch = body.config;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return error(res, 'config must be an object containing maxWeightKg and/or maxBudget and/or contextNote.');
    for (const key of ['maxWeightKg', 'maxBudget', 'contextNote']) if (Object.prototype.hasOwnProperty.call(patch, key)) config[key] = patch[key];
  } else if (body.action === 'add' || body.action === 'remove') {
    const change = body.item;
    if (!change || typeof change !== 'object' || Array.isArray(change)) return error(res, 'item must contain sku and quantity.');
    if (typeof change.sku !== 'string' || !change.sku.trim()) return error(res, 'item.sku must be a non-empty string.');
    if (!CATALOG.some(product => product.sku === change.sku.trim())) return error(res, `Unknown SKU: ${change.sku}.`);
    if (typeof change.quantity !== 'number' || !Number.isFinite(change.quantity) || change.quantity <= 0) return error(res, 'item.quantity must be a positive finite number.');
    const sku = change.sku.trim();
    const existing = items.find(line => line.sku === sku);
    if (body.action === 'add') {
      if (existing) existing.quantity += change.quantity;
      else items.push({ sku, quantity: change.quantity });
    } else {
      if (!existing) return error(res, `SKU is not present in trolley: ${sku}.`);
      existing.quantity -= change.quantity;
      if (existing.quantity < 0) return error(res, `Cannot remove ${change.quantity}; only ${existing.quantity + change.quantity} of ${sku} are in the trolley.`);
      if (existing.quantity === 0) items = items.filter(line => line.sku !== sku);
    }
  } else if (body.action === 'quickScan') {
    const scans = body.items;
    if (!Array.isArray(scans)) return error(res, 'quickScan requires an items array of { sku, quantity } entries.');
    items = scans;
  }

  const result = validateAndCalculate({ ...makeState(config, items) });
  if (!result.ok) return error(res, result.error);
  const state = makeState(config, result.items);
  return res.json({ ok: true, state, metrics: result.metrics, alerts: result.alerts });
});

function deterministicRecommendation(state, metrics, alerts) {
  const lines = Array.isArray(state.items) ? state.items : [];
  const catalogBySku = new Map(CATALOG.map(product => [product.sku, product]));
  const heaviest = lines.map(line => ({ ...catalogBySku.get(line.sku), quantity: line.quantity }))
    .filter(item => item.name).sort((a, b) => b.unitWeightKg - a.unitWeightKg)[0];
  const context = state.contextNote || '';
  const note = context ? ` Context: ${context.slice(0, 220)}.` : '';
  const lead = metrics.status === 'LIMIT_EXCEEDED'
    ? `Hold dispatch and remove or reallocate items; ${metrics.remainingWeightKg < 0 ? `${Math.abs(metrics.remainingWeightKg)} kg over the weight limit` : ''}${metrics.remainingWeightKg < 0 && metrics.remainingBudget < 0 ? ' and ' : ''}${metrics.remainingBudget < 0 ? `${Math.abs(metrics.remainingBudget)} over budget` : ''}.`
    : metrics.status === 'NEAR_LIMIT'
      ? `Proceed cautiously: ${metrics.remainingWeightKg} kg and ${metrics.remainingBudget} budget remain; confirm the next pick fits.`
      : `Trolley is within configured limits with ${metrics.remainingWeightKg} kg and ${metrics.remainingBudget} budget remaining.`;
  const itemText = heaviest ? ` Heaviest selected SKU: ${heaviest.name} (${heaviest.unitWeightKg} kg each, quantity ${heaviest.quantity}).` : ' No items are currently selected.';
  const alertText = alerts.length ? ` Active alerts: ${alerts.map(a => a.message).join(' ')}` : ' No active rule alerts.';
  return `${lead}${itemText}${alertText}${note}`;
}
async function externalRecommendation(state, metrics, alerts) {
  const prompt = `Give a concise 2-3 sentence operational recommendation for this industrial trolley. Consider limits, remaining weight and budget, heaviest selected item, active alerts, and context. State: ${JSON.stringify(state)} Metrics: ${JSON.stringify(metrics)} Alerts: ${JSON.stringify(alerts)} Context: ${state.contextNote || ''}`;
  if (process.env.GEMINI_API_KEY) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 180 } }), signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`Gemini request failed (${response.status}).`);
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
    if (!text) throw new Error('Gemini returned no recommendation.');
    return text;
  }
  if (process.env.OPENAI_API_KEY) {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.2, max_tokens: 180 }), signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`OpenAI request failed (${response.status}).`);
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('OpenAI returned no recommendation.');
    return text;
  }
  return null;
}
app.post('/api/trolley/analyze', async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return error(res, 'Request body must be a JSON object.');
  if (!body.state || typeof body.state !== 'object' || Array.isArray(body.state)) return error(res, 'state must be an object.');
  if (!body.metrics || typeof body.metrics !== 'object' || Array.isArray(body.metrics)) return error(res, 'metrics must be an object.');
  if (!Array.isArray(body.alerts)) return error(res, 'alerts must be an array.');
  if (body.contextNote !== undefined && typeof body.contextNote !== 'string') return error(res, 'contextNote must be a string.');
  const state = { ...body.state, contextNote: body.contextNote ?? body.state.contextNote ?? '' };
  const checked = validateAndCalculate({ maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote, items: state.items });
  if (!checked.ok) return error(res, `Invalid state: ${checked.error}`);
  if (!validConfig(state)) return error(res, 'state must contain valid maxWeightKg, maxBudget, and contextNote values.');
  let recommendation;
  let source = 'fallback';
  try { recommendation = await externalRecommendation(state, checked.metrics, checked.alerts); if (recommendation) source = process.env.GEMINI_API_KEY ? 'gemini' : 'openai'; }
  catch (_err) { recommendation = null; }
  if (!recommendation) recommendation = deterministicRecommendation(state, checked.metrics, checked.alerts);
  return res.json({ ok: true, recommendation, source });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Smart-Trolley API listening on port ${port}`));

