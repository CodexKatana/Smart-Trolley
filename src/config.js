'use strict';

/** Shared request limits and immutable service configuration. */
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
const DEFAULT_CONFIG = Object.freeze({ maxWeightKg: 100, maxBudget: 1000, contextNote: '' });
const EVALUATE_ACTIONS = new Set(['add', 'remove', 'updateConfig', 'reset', 'quickScan']);
const API_METHODS = Object.freeze({
  '/health': 'GET', '/catalog': 'GET', '/trolley/evaluate': 'POST', '/trolley/analyze': 'POST'
});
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

module.exports = { PORT, BODY_LIMIT, MAX_STATE_ITEMS, MAX_QUANTITY, MAX_WEIGHT_KG, MAX_BUDGET, MAX_SKU_LENGTH, MAX_SHIFT_LABEL_LENGTH, MAX_CONTEXT_LENGTH, MAX_RECOMMENDATION_LENGTH, RATE_WINDOW_MS, RATE_MAX, RATE_MAX_KEYS, RATE_PRUNE_INTERVAL_MS, SHUTDOWN_TIMEOUT_MS, DEFAULT_CONFIG, EVALUATE_ACTIONS, API_METHODS, CATALOG };
