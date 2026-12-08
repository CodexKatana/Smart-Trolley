'use strict';

const { CATALOG } = require('./src/config');

/** @typedef {{ sku: string, quantity: number }} TrolleyItem */
/** @typedef {{ maxWeightKg: number, maxBudget: number, contextNote: string, items: TrolleyItem[] }} TrolleyState */
/** @typedef {{ totalItems: number, totalWeightKg: number, weightUtilizationPct: number, remainingWeightKg: number, totalCost: number, budgetUtilizationPct: number, remainingBudget: number, status: 'WITHIN_LIMIT'|'NEAR_LIMIT'|'LIMIT_EXCEEDED' }} TrolleyMetrics */
/** @typedef {{ code: string, severity: 'error'|'warning', message: string }} TrolleyAlert */

const bySku = new Map(CATALOG.map(item => [item.sku, item]));
/**
 * Check for an ordinary non-array object.
 * @param {unknown} value Candidate value.
 * @returns {boolean} Whether the value can be treated as a state record.
 */
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Validate a stateless trolley request and calculate catalog-derived totals and alerts.
 * The input is read only; returned item lines are normalized to SKU and quantity.
 * @param {unknown} input Candidate trolley state.
 * @returns {{ok:false,error:string}|{ok:true,metrics:TrolleyMetrics,alerts:TrolleyAlert[],items:TrolleyItem[]}}
 * @throws {never} Validation failures are returned in the result.
 */
function validateAndCalculate(input) {
  const inputError = validateInput(input);
  if (inputError) return { ok: false, error: inputError };
  const normalizedResult = normalizeItems(input.items);
  if (!normalizedResult.ok) return normalizedResult;
  const metrics = calculateMetrics(input, normalizedResult.items);
  const alerts = calculateAlerts(input, metrics, normalizedResult.items);
  return { ok: true, metrics, alerts, items: normalizedResult.items };
}

/** Validate required state fields and limits. @param {unknown} input Candidate state. @returns {string|null} Error text or null. */
function validateInput(input) {
  if (!isObject(input)) return 'Request must be a JSON object.';
  for (const field of ['maxWeightKg', 'maxBudget', 'contextNote', 'items']) if (!Object.hasOwn(input, field)) return `Missing required field: ${field}.`;
  for (const field of ['maxWeightKg', 'maxBudget']) {
    if (typeof input[field] !== 'number' || !Number.isFinite(input[field]) || input[field] < 0) return `${field} must be a finite, non-negative number.`;
  }
  if (typeof input.contextNote !== 'string') return 'contextNote must be a string.';
  return Array.isArray(input.items) ? null : 'items must be an array.';
}

/** Validate item lines and reduce them to trusted SKU/quantity pairs. @param {unknown[]} items Candidate lines. @returns {object} Normalized lines or validation error. */
function normalizeItems(items) {
  const normalized = [];
  for (let index = 0; index < items.length; index += 1) {
    const line = items[index];
    if (!isObject(line)) return { ok: false, error: `items[${index}] must be an object with sku and quantity.` };
    if (typeof line.sku !== 'string' || !line.sku.trim()) return { ok: false, error: `items[${index}].sku must be a non-empty string.` };
    const product = bySku.get(line.sku.trim());
    if (!product) return { ok: false, error: `Unknown SKU: ${line.sku}.` };
    if (typeof line.quantity !== 'number' || !Number.isFinite(line.quantity) || line.quantity <= 0) return { ok: false, error: `items[${index}].quantity must be a positive finite number.` };
    normalized.push({ sku: product.sku, quantity: line.quantity });
  }
  return { ok: true, items: normalized };
}

/** Compute totals, utilization and overall status. @param {object} input Valid state. @param {TrolleyItem[]} items Normalized lines. @returns {TrolleyMetrics} Metrics. */
function calculateMetrics(input, items) {
  const totalItems = items.reduce((sum, line) => sum + line.quantity, 0);
  const totalWeightKg = round(items.reduce((sum, line) => sum + bySku.get(line.sku).unitWeightKg * line.quantity, 0), 3);
  // Explicit empty handling avoids charging a $2 reduce seed to a zero-item trolley.
  const totalCost = items.length ? round(items.reduce((sum, line) => sum + bySku.get(line.sku).unitCost * line.quantity, 0), 2) : 0;
  const weightUtilizationPct = utilization(totalWeightKg, input.maxWeightKg);
  const budgetUtilizationPct = utilization(totalCost, input.maxBudget);
  const remainingWeightKg = round(input.maxWeightKg - totalWeightKg, 3);
  const remainingBudget = round(input.maxBudget - totalCost, 2);
  const weightExceeded = totalWeightKg > input.maxWeightKg;
  const budgetExceeded = totalCost > input.maxBudget;
  const near = !weightExceeded && !budgetExceeded && (weightUtilizationPct >= 80 || budgetUtilizationPct >= 80);
  const status = weightExceeded || budgetExceeded ? 'LIMIT_EXCEEDED' : near ? 'NEAR_LIMIT' : 'WITHIN_LIMIT';
  return { totalItems, totalWeightKg, weightUtilizationPct, remainingWeightKg, totalCost, budgetUtilizationPct, remainingBudget, status };
}

/** Calculate safe utilization for zero and positive limits. @param {number} used Consumed amount. @param {number} limit Maximum amount. @returns {number} Rounded percentage. */
function utilization(used, limit) { return limit === 0 ? (used > 0 ? 100 : 0) : round(used / limit * 100, 2); }

/** Build limit and material-compatibility alerts. @param {object} input Valid limits. @param {TrolleyMetrics} metrics Calculated metrics. @param {TrolleyItem[]} items Normalized lines. @returns {TrolleyAlert[]} Current alerts. */
function calculateAlerts(input, metrics, items) {
  const alerts = [];
  addLimitAlerts(alerts, input, metrics);
  addCompatibilityAlert(alerts, items);
  return alerts;
}

/** Add weight, budget and near-limit alerts in stable order. @param {TrolleyAlert[]} alerts Mutable output. @param {object} input Limits. @param {TrolleyMetrics} metrics Metrics. @returns {void} Nothing. */
function addLimitAlerts(alerts, input, metrics) {
  const overweight = metrics.totalWeightKg > input.maxWeightKg;
  const overBudget = metrics.totalCost > input.maxBudget;
  if (overweight) alerts.push({ code: 'OVERWEIGHT', severity: 'error', message: `Trolley weight exceeds its ${input.maxWeightKg} kg limit by ${Math.abs(metrics.remainingWeightKg)} kg.` });
  if (overBudget) alerts.push({ code: 'OVER_BUDGET', severity: 'error', message: `Trolley cost exceeds its budget by ${Math.abs(metrics.remainingBudget)}.` });
  if (!overweight && metrics.weightUtilizationPct >= 80) alerts.push({ code: 'WEIGHT_NEAR_LIMIT', severity: 'warning', message: `Weight capacity is at ${metrics.weightUtilizationPct}% (80% or more).` });
  if (!overBudget && metrics.budgetUtilizationPct >= 80) alerts.push({ code: 'BUDGET_NEAR_LIMIT', severity: 'warning', message: `Budget usage is at ${metrics.budgetUtilizationPct}% (80% or more).` });
}

/** Add the existing hazmat segregation alert where categories conflict. @param {TrolleyAlert[]} alerts Mutable output. @param {TrolleyItem[]} items Normalized lines. @returns {void} Nothing. */
function addCompatibilityAlert(alerts, items) {
  const categories = new Set(items.map(line => bySku.get(line.sku).category));
  const conflicts = ['Electrical', 'Packaging'].filter(category => categories.has(category));
  if (categories.has('Chemical/Hazmat') && conflicts.length) alerts.push({ code: 'INCOMPATIBLE_ITEMS', severity: 'warning', message: `Chemical/Hazmat items are combined with ${conflicts.join(' and ')} items. Separate or verify approved segregation before transport.` });
}
/**
 * Round a finite calculation to the requested decimal precision.
 * @param {number} value Number to round.
 * @param {number} digits Decimal places.
 * @returns {number} Rounded value.
 */
function round(value, digits) { const scale = 10 ** digits; return Math.round((value + Number.EPSILON) * scale) / scale; }

module.exports = { CATALOG, validateAndCalculate };

