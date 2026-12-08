'use strict';

/** @typedef {{ sku: string, quantity: number }} TrolleyItem */
/** @typedef {{ maxWeightKg: number, maxBudget: number, contextNote: string, items: TrolleyItem[] }} TrolleyState */
/** @typedef {{ totalItems: number, totalWeightKg: number, weightUtilizationPct: number, remainingWeightKg: number, totalCost: number, budgetUtilizationPct: number, remainingBudget: number, status: 'WITHIN_LIMIT'|'NEAR_LIMIT'|'LIMIT_EXCEEDED' }} TrolleyMetrics */
/** @typedef {{ code: string, severity: 'error'|'warning', message: string }} TrolleyAlert */

const CATALOG = Object.freeze([
  { sku: 'BRG-6205', name: 'Sealed Deep Groove Ball Bearing 6205', category: 'Mechanical', unitWeightKg: 0.36, unitCost: 18.5, hazardClass: 'None' },
  { sku: 'MTR-075', name: '0.75 kW Three-Phase Induction Motor', category: 'Electrical', unitWeightKg: 12.4, unitCost: 289, hazardClass: 'None' },
  { sku: 'CBL-4C25', name: 'Industrial Power Cable 4-Core 2.5 mm² (10 m)', category: 'Electrical', unitWeightKg: 2.1, unitCost: 42, hazardClass: 'None' },
  { sku: 'SOL-EPDM', name: 'EPDM Industrial Gasket Sheet (1 m²)', category: 'Mechanical', unitWeightKg: 3.8, unitCost: 31.75, hazardClass: 'None' },
  { sku: 'CLN-ALK5', name: 'Alkaline Parts Cleaner (5 L)', category: 'Chemical/Hazmat', unitWeightKg: 5.4, unitCost: 24.9, hazardClass: 'Corrosive' },
  { sku: 'LUB-ISO46', name: 'Hydraulic Oil ISO VG 46 (20 L)', category: 'Chemical/Hazmat', unitWeightKg: 18.2, unitCost: 67, hazardClass: 'Combustible liquid' },
  { sku: 'BOX-4040', name: 'Double-Wall Corrugated Shipping Carton (40 × 40 cm)', category: 'Packaging', unitWeightKg: 0.62, unitCost: 2.4, hazardClass: 'None' },
  { sku: 'PAL-HT', name: 'Heat-Treated Wooden Pallet (120 × 100 cm)', category: 'Packaging', unitWeightKg: 22, unitCost: 19, hazardClass: 'None' },
  { sku: 'PPE-NITR', name: 'Chemical-Resistant Nitrile Gloves (pair)', category: 'Safety', unitWeightKg: 0.12, unitCost: 3.8, hazardClass: 'None' },
  { sku: 'SNS-PROX', name: 'Inductive Proximity Sensor M12, PNP', category: 'Electrical', unitWeightKg: 0.09, unitCost: 36.5, hazardClass: 'None' }
]);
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
  if (!isObject(input)) return { ok: false, error: 'Request must be a JSON object.' };
  for (const field of ['maxWeightKg', 'maxBudget', 'contextNote', 'items']) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) return { ok: false, error: `Missing required field: ${field}.` };
  }
  for (const field of ['maxWeightKg', 'maxBudget']) {
    if (typeof input[field] !== 'number' || !Number.isFinite(input[field]) || input[field] < 0) {
      return { ok: false, error: `${field} must be a finite, non-negative number.` };
    }
  }
  if (typeof input.contextNote !== 'string') return { ok: false, error: 'contextNote must be a string.' };
  if (!Array.isArray(input.items)) return { ok: false, error: 'items must be an array.' };

  const normalized = [];
  for (let i = 0; i < input.items.length; i += 1) {
    const line = input.items[i];
    if (!isObject(line)) return { ok: false, error: `items[${i}] must be an object with sku and quantity.` };
    if (typeof line.sku !== 'string' || !line.sku.trim()) return { ok: false, error: `items[${i}].sku must be a non-empty string.` };
    const product = bySku.get(line.sku.trim());
    if (!product) return { ok: false, error: `Unknown SKU: ${line.sku}.` };
    if (typeof line.quantity !== 'number' || !Number.isFinite(line.quantity) || line.quantity <= 0) {
      return { ok: false, error: `items[${i}].quantity must be a positive finite number.` };
    }
    normalized.push({ sku: product.sku, quantity: line.quantity });
  }

  const totalItems = normalized.reduce((sum, line) => sum + line.quantity, 0);
  const totalWeightKg = round(normalized.reduce((sum, line) => sum + bySku.get(line.sku).unitWeightKg * line.quantity, 0), 3);
  // Seed with zero: using the precision argument (2) as reduce's seed charged
  // every empty trolley $2 and reduced its remaining budget by the same amount.
  const totalCost = normalized.length === 0 ? 0 : round(normalized.reduce((sum, line) => sum + bySku.get(line.sku).unitCost * line.quantity, 0), 2);
  const weightUtilizationPct = input.maxWeightKg === 0 ? (totalWeightKg > 0 ? 100 : 0) : round(totalWeightKg / input.maxWeightKg * 100, 2);
  const budgetUtilizationPct = input.maxBudget === 0 ? (totalCost > 0 ? 100 : 0) : round(totalCost / input.maxBudget * 100, 2);
  const remainingWeightKg = round(input.maxWeightKg - totalWeightKg, 3);
  const remainingBudget = round(input.maxBudget - totalCost, 2);
  const weightExceeded = totalWeightKg > input.maxWeightKg;
  const budgetExceeded = totalCost > input.maxBudget;
  const near = !weightExceeded && !budgetExceeded && (weightUtilizationPct >= 80 || budgetUtilizationPct >= 80);
  const status = weightExceeded || budgetExceeded ? 'LIMIT_EXCEEDED' : near ? 'NEAR_LIMIT' : 'WITHIN_LIMIT';
  const alerts = [];
  if (weightExceeded) alerts.push({ code: 'OVERWEIGHT', severity: 'error', message: `Trolley weight exceeds its ${input.maxWeightKg} kg limit by ${Math.abs(remainingWeightKg)} kg.` });
  if (budgetExceeded) alerts.push({ code: 'OVER_BUDGET', severity: 'error', message: `Trolley cost exceeds its budget by ${Math.abs(remainingBudget)}.` });
  if (!weightExceeded && weightUtilizationPct >= 80) alerts.push({ code: 'WEIGHT_NEAR_LIMIT', severity: 'warning', message: `Weight capacity is at ${weightUtilizationPct}% (80% or more).` });
  if (!budgetExceeded && budgetUtilizationPct >= 80) alerts.push({ code: 'BUDGET_NEAR_LIMIT', severity: 'warning', message: `Budget usage is at ${budgetUtilizationPct}% (80% or more).` });
  const categories = new Set(normalized.map(line => bySku.get(line.sku).category));
  if (categories.has('Chemical/Hazmat') && (categories.has('Electrical') || categories.has('Packaging'))) {
    const withCategories = ['Electrical', 'Packaging'].filter(category => categories.has(category)).join(' and ');
    alerts.push({ code: 'INCOMPATIBLE_ITEMS', severity: 'warning', message: `Chemical/Hazmat items are combined with ${withCategories} items. Separate or verify approved segregation before transport.` });
  }
  return { ok: true, metrics: { totalItems, totalWeightKg, weightUtilizationPct, remainingWeightKg, totalCost, budgetUtilizationPct, remainingBudget, status }, alerts, items: normalized };
}
/**
 * Round a finite calculation to the requested decimal precision.
 * @param {number} value Number to round.
 * @param {number} digits Decimal places.
 * @returns {number} Rounded value.
 */
function round(value, digits) { const scale = 10 ** digits; return Math.round((value + Number.EPSILON) * scale) / scale; }

module.exports = { CATALOG, validateAndCalculate };

