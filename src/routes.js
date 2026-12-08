'use strict';

const express = require('express');
const { CATALOG, DEFAULT_CONFIG, MAX_CONTEXT_LENGTH, MAX_RECOMMENDATION_LENGTH } = require('./config');
const { validateEvaluateRequest, validateAnalyzeRequest } = require('./validation');
const { sendError } = require('./middleware/security');
const { validateAndCalculate } = require('../trolleyEngine');

/** Build API routes while preserving their response contracts. @returns {import('express').Router} API router. */
function createApiRouter() {
  const router = express.Router();
  router.get('/health', (_req, res) => res.json({ ok: true, status: 'healthy' }));
  router.get('/catalog', (_req, res) => res.json({ ok: true, catalog: CATALOG }));
  router.post('/trolley/evaluate', evaluateRoute);
  router.post('/trolley/analyze', analyzeRoute);
  return router;
}

/** Load the supplied state or default configuration for one action. @param {object} body Validated request. @returns {{config:object,items:object[]}} Working values. */
function loadWorkingState(body) {
  const state = body.state || {};
  return {
    config: { maxWeightKg: state.maxWeightKg === undefined ? DEFAULT_CONFIG.maxWeightKg : state.maxWeightKg, maxBudget: state.maxBudget === undefined ? DEFAULT_CONFIG.maxBudget : state.maxBudget, contextNote: state.contextNote === undefined ? DEFAULT_CONFIG.contextNote : state.contextNote },
    items: Array.isArray(state.items) ? state.items.map(line => ({ ...line })) : []
  };
}

/** Apply updateConfig values to current configuration. @param {object} config Configuration. @param {object} patch Validated values. @returns {object} Updated config. */
function updateConfig(config, patch) {
  for (const field of ['maxWeightKg', 'maxBudget', 'contextNote']) if (Object.hasOwn(patch, field)) config[field] = patch[field];
  return config;
}

/** Validate a change and update one item line. @param {object[]} items Current lines. @param {object} change Requested line. @param {string} action add or remove. @returns {{items?:object[],error?:string}} Action result. */
function changeItem(items, change, action) {
  const product = CATALOG.find(entry => entry.sku === change.sku.trim());
  if (!product) return { error: `Unknown SKU: ${change.sku}.` };
  if (typeof change.quantity !== 'number' || !Number.isFinite(change.quantity) || change.quantity <= 0) return { error: 'item.quantity must be a positive finite number.' };
  const sku = change.sku.trim();
  const existing = items.find(line => line.sku === sku);
  if (action === 'add') return { items: existing ? items.map(line => line.sku === sku ? { ...line, quantity: line.quantity + change.quantity } : line) : [...items, { sku, quantity: change.quantity }] };
  if (!existing) return { error: `SKU is not present in trolley: ${sku}.` };
  const remaining = existing.quantity - change.quantity;
  if (remaining < 0) return { error: `Cannot remove ${change.quantity}; only ${existing.quantity} of ${sku} are in the trolley.` };
  return { items: remaining === 0 ? items.filter(line => line.sku !== sku) : items.map(line => line.sku === sku ? { ...line, quantity: remaining } : line) };
}

/** Apply a requested evaluate action to working values. @param {object} body Validated request. @param {object} work Working state. @returns {string|null} Error, if any. */
function applyAction(body, work) {
  if (body.action === 'reset') { work.config = { ...DEFAULT_CONFIG }; work.items = []; return null; }
  if (body.action === 'updateConfig') { updateConfig(work.config, body.config); return null; }
  if (body.action === 'quickScan') { work.items = body.items.map(line => ({ ...line })); return null; }
  const changed = changeItem(work.items, body.item, body.action);
  if (changed.error) return changed.error;
  work.items = changed.items;
  return null;
}

/** Validate, mutate a request-local state, and calculate current trolley metrics. @param {object} req Request. @param {object} res Response. @returns {object} JSON response. */
function evaluateRoute(req, res) {
  const checked = validateEvaluateRequest(req.body);
  if (!checked.ok) return sendError(res, checked.error);
  const work = loadWorkingState(checked.value);
  const actionError = applyAction(checked.value, work);
  if (actionError) return sendError(res, actionError);
  const result = validateAndCalculate({ ...work.config, items: work.items });
  if (!result.ok) return sendError(res, result.error);
  return res.json({ ok: true, state: { ...work.config, items: result.items }, metrics: result.metrics, alerts: result.alerts });
}

/** Recalculate a state before constructing concise deterministic advice. @param {object} state Validated state. @param {object} metrics Engine metrics. @param {object[]} alerts Engine alerts. @returns {string} Operational advice. */
function deterministicRecommendation(state, metrics, alerts) {
  const items = state.items || [];
  const products = new Map(CATALOG.map(product => [product.sku, product]));
  const heaviest = items.map(line => ({ ...products.get(line.sku), quantity: line.quantity })).filter(item => item.name).sort((a, b) => b.unitWeightKg - a.unitWeightKg)[0];
  const note = state.contextNote ? ` Context: ${state.contextNote.slice(0, MAX_CONTEXT_LENGTH)}.` : '';
  const lead = recommendationLead(metrics);
  const itemText = heaviest ? ` Heaviest selected SKU: ${heaviest.name} (${heaviest.unitWeightKg} kg each, quantity ${heaviest.quantity}).` : ' No items are currently selected.';
  const alertText = alerts.length ? ` Active alerts: ${alerts.map(alert => alert.message).join(' ')}` : ' No active rule alerts.';
  return `${lead}${itemText}${alertText}${note}`;
}

/** Explain current trolley status in one sentence. @param {object} metrics Engine metrics. @returns {string} Status guidance. */
function recommendationLead(metrics) {
  if (metrics.status === 'NEAR_LIMIT') return `Proceed cautiously: ${metrics.remainingWeightKg} kg and ${metrics.remainingBudget} budget remain; confirm the next pick fits.`;
  if (metrics.status === 'WITHIN_LIMIT') return `Trolley is within configured limits with ${metrics.remainingWeightKg} kg and ${metrics.remainingBudget} budget remaining.`;
  const weight = metrics.remainingWeightKg < 0 ? `${Math.abs(metrics.remainingWeightKg)} kg over the weight limit` : '';
  const budget = metrics.remainingBudget < 0 ? `${Math.abs(metrics.remainingBudget)} over budget` : '';
  return `Hold dispatch and remove or reallocate items; ${[weight, budget].filter(Boolean).join(' and ')}.`;
}

/** Request one optional configured AI provider under a fixed timeout. @param {string} prompt Recommendation prompt. @returns {Promise<string|null>} Provider text. */
async function externalRecommendation(prompt) {
  const provider = process.env.GEMINI_API_KEY ? 'gemini' : process.env.OPENAI_API_KEY ? 'openai' : '';
  if (!provider) return null;
  const response = provider === 'gemini' ? await requestGemini(prompt) : await requestOpenAI(prompt);
  if (!response.ok) throw new Error(`${provider} recommendation request failed.`);
  const data = await response.json();
  const text = provider === 'gemini' ? data.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim() : data.choices?.[0]?.message?.content?.trim();
  return text ? text.slice(0, MAX_RECOMMENDATION_LENGTH) : null;
}

/** Send the configured Gemini request. @param {string} prompt Prompt. @returns {Promise<Response>} Provider response. */
function requestGemini(prompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
  return fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 180 } }), signal: AbortSignal.timeout(8000) });
}

/** Send the configured OpenAI request. @param {string} prompt Prompt. @returns {Promise<Response>} Provider response. */
function requestOpenAI(prompt) {
  return fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.2, max_tokens: 180 }), signal: AbortSignal.timeout(8000) });
}

/** Verify trolley state from the engine and safely fall back when AI is unavailable. @param {object} req Request. @param {object} res Response. @returns {Promise<object>} JSON recommendation. */
async function analyzeRoute(req, res) {
  const validated = validateAnalyzeRequest(req.body);
  if (!validated.ok) return sendError(res, validated.error);
  const { state } = validated.value;
  const checked = validateAndCalculate({ maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote, items: state.items });
  if (!checked.ok) return sendError(res, `Invalid state: ${checked.error}`);
  const result = await buildRecommendation(state, checked.metrics, checked.alerts);
  return res.json({ ok: true, recommendation: result.recommendation, source: result.source });
}

/** Select AI advice or deterministic fallback. @param {object} state Valid state. @param {object} metrics Recalculated metrics. @param {object[]} alerts Recalculated alerts. @returns {Promise<{recommendation:string,source:string}>} Advice. */
async function buildRecommendation(state, metrics, alerts) {
  const prompt = `Give a concise 2-3 sentence operational recommendation for this industrial trolley. Consider limits, remaining weight and budget, heaviest selected item, active alerts, and context. State: ${JSON.stringify(state)} Metrics: ${JSON.stringify(metrics)} Alerts: ${JSON.stringify(alerts)} Context: ${state.contextNote || ''}`;
  try {
    const recommendation = await externalRecommendation(prompt);
    if (recommendation) return { recommendation, source: process.env.GEMINI_API_KEY ? 'gemini' : 'openai' };
  } catch { /* Provider failures intentionally fall through to deterministic advice. */ }
  return { recommendation: deterministicRecommendation(state, metrics, alerts), source: 'fallback' };
}

module.exports = { createApiRouter };
