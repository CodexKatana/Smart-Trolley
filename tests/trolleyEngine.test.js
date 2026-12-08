process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { CATALOG, validateAndCalculate } = require('../trolleyEngine');

const base = { maxWeightKg: 100, maxBudget: 1000, contextNote: '', items: [] };
const calculate = (patch = {}) => validateAndCalculate({ ...base, ...patch });
const codes = result => result.alerts.map(alert => alert.code);

describe('trolleyEngine catalog integrity', () => {
  it('contains exactly ten industrial SKUs', () => assert.equal(CATALOG.length, 10));
  it('uses unique SKU identifiers', () => assert.equal(new Set(CATALOG.map(item => item.sku)).size, CATALOG.length));
  it('gives every SKU a non-empty name', () => CATALOG.forEach(item => assert.ok(item.name.trim())));
  it('uses finite positive unit weights', () => CATALOG.forEach(item => assert.ok(Number.isFinite(item.unitWeightKg) && item.unitWeightKg > 0)));
  it('uses finite positive unit costs', () => CATALOG.forEach(item => assert.ok(Number.isFinite(item.unitCost) && item.unitCost > 0)));
  it('uses only the five documented categories', () => {
    const allowed = new Set(['Mechanical', 'Electrical', 'Chemical/Hazmat', 'Packaging', 'Safety']);
    CATALOG.forEach(item => assert.ok(allowed.has(item.category)));
  });
  it('represents all five categories', () => {
    const represented = new Set(CATALOG.map(item => item.category));
    ['Mechanical', 'Electrical', 'Chemical/Hazmat', 'Packaging', 'Safety'].forEach(category => assert.ok(represented.has(category)));
  });
  it('uses non-empty hazard classes for every product', () => CATALOG.forEach(item => assert.ok(typeof item.hazardClass === 'string' && item.hazardClass.length > 0)));
  it('includes at least one Chemical/Hazmat product', () => assert.ok(CATALOG.some(item => item.category === 'Chemical/Hazmat')));
});

describe('trolleyEngine calculations and limits', () => {
  it('returns exact zero totals for an empty trolley', () => {
    const result = calculate();
    assert.equal(result.ok, true);
    assert.deepEqual([result.metrics.totalItems, result.metrics.totalWeightKg, result.metrics.totalCost], [0, 0, 0]);
  });
  it('preserves the full budget on an empty trolley', () => assert.equal(calculate().metrics.remainingBudget, 1000));
  it('calculates a bearing line from the catalog', () => {
    const result = calculate({ items: [{ sku: 'BRG-6205', quantity: 1 }] });
    assert.deepEqual([result.metrics.totalItems, result.metrics.totalWeightKg, result.metrics.totalCost], [1, 0.36, 18.5]);
  });
  it('calculates repeated SKU quantity from the supplied state', () => {
    const result = calculate({ items: [{ sku: 'BRG-6205', quantity: 2 }] });
    assert.deepEqual([result.metrics.totalItems, result.metrics.totalWeightKg, result.metrics.totalCost], [2, 0.72, 37]);
  });
  it('recomputes totals after a line quantity is decremented', () => {
    const result = calculate({ items: [{ sku: 'BRG-6205', quantity: 1 }] });
    assert.equal(result.metrics.totalCost, 18.5);
  });
  it('recomputes totals after the last item line is removed', () => {
    const result = calculate({ items: [] });
    assert.deepEqual([result.metrics.totalItems, result.metrics.totalWeightKg, result.metrics.totalCost], [0, 0, 0]);
  });
  it('sums different catalog items using their catalog unit values', () => {
    const result = calculate({ items: [{ sku: 'BRG-6205', quantity: 2 }, { sku: 'BOX-4040', quantity: 3 }] });
    assert.equal(result.metrics.totalItems, 5);
    assert.equal(result.metrics.totalWeightKg, 2.58);
    assert.equal(result.metrics.totalCost, 44.2);
  });
  it('rounds calculated decimal totals without binary float artifacts', () => {
    const result = calculate({ items: [{ sku: 'SOL-EPDM', quantity: 3 }] });
    assert.equal(result.metrics.totalWeightKg, 11.4);
    assert.equal(result.metrics.totalCost, 95.25);
    assert.doesNotMatch(String(result.metrics.totalWeightKg), /7\.199999999999999/);
  });
  it('accepts positive fractional quantities as the engine currently defines', () => {
    const result = calculate({ items: [{ sku: 'BRG-6205', quantity: 1.5 }] });
    assert.equal(result.ok, true);
    assert.equal(result.metrics.totalWeightKg, 0.54);
    assert.equal(result.metrics.totalCost, 27.75);
  });
  it('ignores client-supplied per-item cost, weight, category, and hazard data', () => {
    const result = calculate({ items: [{ sku: 'MTR-075', quantity: 1, unitWeightKg: 0.001, unitCost: 0, category: 'Safety', hazardClass: 'None' }] });
    assert.equal(result.metrics.totalWeightKg, 12.4);
    assert.equal(result.metrics.totalCost, 289);
    assert.equal(result.alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS'), false);
  });
  it('does not flag a load exactly at its weight limit as overweight', () => {
    const result = calculate({ maxWeightKg: 12.4, items: [{ sku: 'MTR-075', quantity: 1 }] });
    assert.equal(codes(result).includes('OVERWEIGHT'), false);
    assert.equal(result.metrics.status, 'NEAR_LIMIT');
  });
  it('flags a load just over its weight limit with OVERWEIGHT', () => {
    const result = calculate({ maxWeightKg: 12.4, items: [{ sku: 'MTR-075', quantity: 1.01 }] });
    assert.equal(result.metrics.status, 'LIMIT_EXCEEDED');
    assert.ok(codes(result).includes('OVERWEIGHT'));
  });
  it('does not flag a cost exactly at budget as over budget', () => {
    const result = calculate({ maxBudget: 18.5, items: [{ sku: 'BRG-6205', quantity: 1 }] });
    assert.equal(codes(result).includes('OVER_BUDGET'), false);
    assert.equal(result.metrics.status, 'NEAR_LIMIT');
  });
  it('flags a cost just over budget with OVER_BUDGET', () => {
    const result = calculate({ maxBudget: 18.5, items: [{ sku: 'BRG-6205', quantity: 1.01 }] });
    assert.equal(result.metrics.status, 'LIMIT_EXCEEDED');
    assert.ok(codes(result).includes('OVER_BUDGET'));
  });
  it('can report weight and budget breaches together', () => {
    const result = calculate({ maxWeightKg: 12.4, maxBudget: 100, items: [{ sku: 'MTR-075', quantity: 2 }] });
    assert.equal(result.metrics.status, 'LIMIT_EXCEEDED');
    assert.ok(codes(result).includes('OVERWEIGHT'));
    assert.ok(codes(result).includes('OVER_BUDGET'));
  });
  it('sets NEAR_LIMIT at exactly eighty percent weight utilization', () => {
    const result = calculate({ maxWeightKg: 15.5, items: [{ sku: 'MTR-075', quantity: 1 }] });
    assert.equal(result.metrics.weightUtilizationPct, 80);
    assert.equal(result.metrics.status, 'NEAR_LIMIT');
    assert.ok(codes(result).includes('WEIGHT_NEAR_LIMIT'));
  });
  it('sets NEAR_LIMIT at exactly eighty percent budget utilization', () => {
    const result = calculate({ maxBudget: 23.125, items: [{ sku: 'BRG-6205', quantity: 1 }] });
    assert.equal(result.metrics.budgetUtilizationPct, 80);
    assert.equal(result.metrics.status, 'NEAR_LIMIT');
    assert.ok(codes(result).includes('BUDGET_NEAR_LIMIT'));
  });
  it('re-evaluates existing items against tightened limits', () => {
    const result = calculate({ maxWeightKg: 10, maxBudget: 20, items: [{ sku: 'MTR-075', quantity: 1 }] });
    assert.equal(result.metrics.status, 'LIMIT_EXCEEDED');
    assert.ok(codes(result).includes('OVERWEIGHT'));
    assert.ok(codes(result).includes('OVER_BUDGET'));
  });
  it('allows zero limits for an empty trolley as the engine currently defines', () => {
    const result = calculate({ maxWeightKg: 0, maxBudget: 0 });
    assert.equal(result.ok, true);
    assert.equal(result.metrics.status, 'WITHIN_LIMIT');
    assert.equal(result.metrics.weightUtilizationPct, 0);
    assert.equal(result.metrics.budgetUtilizationPct, 0);
  });
  it('rejects a negative weight limit', () => assert.match(calculate({ maxWeightKg: -1 }).error, /maxWeightKg must be a finite, non-negative number/));
  it('rejects a negative budget limit', () => assert.match(calculate({ maxBudget: -1 }).error, /maxBudget must be a finite, non-negative number/));
  it('rejects a non-finite numeric limit', () => assert.match(calculate({ maxWeightKg: Infinity }).error, /maxWeightKg must be a finite, non-negative number/));
});

describe('trolleyEngine compatibility and input handling', () => {
  it('warns when Chemical/Hazmat is combined with Electrical', () => {
    const result = calculate({ items: [{ sku: 'CLN-ALK5', quantity: 1 }, { sku: 'MTR-075', quantity: 1 }] });
    assert.ok(codes(result).includes('INCOMPATIBLE_ITEMS'));
    assert.equal(result.alerts.find(alert => alert.code === 'INCOMPATIBLE_ITEMS').severity, 'warning');
  });
  it('warns when Chemical/Hazmat is combined with Packaging', () => {
    const result = calculate({ items: [{ sku: 'CLN-ALK5', quantity: 1 }, { sku: 'BOX-4040', quantity: 1 }] });
    assert.ok(codes(result).includes('INCOMPATIBLE_ITEMS'));
  });
  it('does not warn for a hazmat item by itself', () => assert.equal(codes(calculate({ items: [{ sku: 'CLN-ALK5', quantity: 1 }] })).includes('INCOMPATIBLE_ITEMS'), false));
  it('does not warn for hazmat with Mechanical', () => assert.equal(codes(calculate({ items: [{ sku: 'CLN-ALK5', quantity: 1 }, { sku: 'BRG-6205', quantity: 1 }] })).includes('INCOMPATIBLE_ITEMS'), false));
  it('does not warn for hazmat with Safety', () => assert.equal(codes(calculate({ items: [{ sku: 'CLN-ALK5', quantity: 1 }, { sku: 'PPE-NITR', quantity: 1 }] })).includes('INCOMPATIBLE_ITEMS'), false));
  it('clears the compatibility warning when the conflicting item is absent', () => assert.equal(codes(calculate({ items: [{ sku: 'CLN-ALK5', quantity: 1 }] })).includes('INCOMPATIBLE_ITEMS'), false));
  it('rejects an unknown SKU without throwing', () => assert.match(calculate({ items: [{ sku: 'UNKNOWN', quantity: 1 }] }).error, /Unknown SKU/));
  it('rejects an empty or whitespace SKU', () => assert.match(calculate({ items: [{ sku: '   ', quantity: 1 }] }).error, /sku must be a non-empty string/));
  it('trims surrounding SKU whitespace and returns the catalog SKU', () => assert.equal(calculate({ items: [{ sku: ' BRG-6205 ', quantity: 1 }] }).items[0].sku, 'BRG-6205'));
  it('treats SKU codes as case-sensitive', () => assert.match(calculate({ items: [{ sku: 'brg-6205', quantity: 1 }] }).error, /Unknown SKU/));
  it('handles an extremely long unknown SKU safely', () => assert.match(calculate({ items: [{ sku: 'X'.repeat(20_000), quantity: 1 }] }).error, /Unknown SKU/));
  it('does not treat __proto__ as a catalog SKU', () => assert.match(calculate({ items: [{ sku: '__proto__', quantity: 1 }] }).error, /Unknown SKU/));
  it('does not treat constructor as a catalog SKU', () => assert.match(calculate({ items: [{ sku: 'constructor', quantity: 1 }] }).error, /Unknown SKU/));
  it('rejects zero quantity', () => assert.match(calculate({ items: [{ sku: 'BRG-6205', quantity: 0 }] }).error, /positive finite number/));
  it('rejects negative quantity', () => assert.match(calculate({ items: [{ sku: 'BRG-6205', quantity: -1 }] }).error, /positive finite number/));
  it('rejects NaN, Infinity, and negative Infinity quantities', () => {
    for (const quantity of [NaN, Infinity, -Infinity]) assert.match(calculate({ items: [{ sku: 'BRG-6205', quantity }] }).error, /positive finite number/);
  });
  it('rejects numeric-string quantity', () => assert.match(calculate({ items: [{ sku: 'BRG-6205', quantity: '2' }] }).error, /positive finite number/));
  it('rejects null and undefined quantities', () => {
    for (const quantity of [null, undefined]) assert.match(calculate({ items: [{ sku: 'BRG-6205', quantity }] }).error, /positive finite number/);
  });
  it('calculates a very large safe-integer quantity without an uncaught exception', () => {
    const result = calculate({ items: [{ sku: 'BRG-6205', quantity: Number.MAX_SAFE_INTEGER }] });
    assert.equal(result.ok, true);
    assert.ok(Number.isFinite(result.metrics.totalCost));
  });
  it('rejects each missing required state field', () => {
    for (const field of ['maxWeightKg', 'maxBudget', 'contextNote', 'items']) {
      const input = { ...base };
      delete input[field];
      assert.match(validateAndCalculate(input).error, new RegExp(`Missing required field: ${field}`));
    }
  });
  it('rejects non-object state and array state', () => {
    assert.equal(validateAndCalculate(null).ok, false);
    assert.equal(validateAndCalculate([]).ok, false);
  });
  it('rejects a non-string context note', () => assert.match(calculate({ contextNote: 12 }).error, /contextNote must be a string/));
  it('rejects a non-array item list', () => assert.match(calculate({ items: {} }).error, /items must be an array/));
  it('is deterministic for identical inputs', () => {
    const input = { ...base, items: [{ sku: 'BRG-6205', quantity: 2 }] };
    assert.deepEqual(validateAndCalculate(input), validateAndCalculate(input));
  });
  it('does not mutate a deeply frozen state input', () => {
    const input = Object.freeze({ ...base, items: Object.freeze([Object.freeze({ sku: 'BRG-6205', quantity: 1, unitCost: 0 })]) });
    assert.doesNotThrow(() => validateAndCalculate(input));
    assert.equal(input.items[0].unitCost, 0);
  });
});