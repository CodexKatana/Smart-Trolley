'use strict';

const { EVALUATE_ACTIONS, MAX_BUDGET, MAX_CONTEXT_LENGTH, MAX_QUANTITY, MAX_SHIFT_LABEL_LENGTH, MAX_SKU_LENGTH, MAX_STATE_ITEMS, MAX_WEIGHT_KG } = require('./config');

/** Check whether a value is a plain JSON object. @param {unknown} value Candidate value. @returns {boolean} Plain-object status. */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Bound and normalize client text. @param {string} value Text value. @param {number} maxLength Maximum length. @returns {string} Clean text. */
function cleanText(value, maxLength) { return value.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, maxLength); }

/** Create a clean validation failure. @param {string} message Error message. @returns {{ok:false,error:string}} Failure. */
function invalid(message) { return { ok: false, error: message }; }

/** Validate one numeric limit against its configured maximum. @param {object} input Source object. @param {string} field Limit field. @param {number} maximum Upper bound. @returns {string|null} Validation message. */
function limitError(input, field, maximum) {
  const value = input[field];
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) > maximum ? `${field} exceeds the supported maximum of ${maximum}.` : null;
}

/** Validate and copy trolley state. @param {unknown} input Candidate state. @param {{evaluate?:boolean}} [options] Select error wording. @returns {{ok:boolean,error?:string,value?:object}} Validated state. */
function validateState(input, options = {}) {
  if (!isPlainObject(input)) return invalid('state must be an object.');
  const state = {};
  for (const [field, maximum] of [['maxWeightKg', MAX_WEIGHT_KG], ['maxBudget', MAX_BUDGET]]) {
    if (!Object.hasOwn(input, field)) continue;
    const message = limitError(input, field, maximum);
    if (message) return invalid(message);
    state[field] = input[field];
  }
  if (Object.hasOwn(input, 'contextNote')) {
    if (typeof input.contextNote !== 'string') return invalid('contextNote must be a string.');
    state.contextNote = cleanText(input.contextNote, MAX_CONTEXT_LENGTH);
  }
  if (Object.hasOwn(input, 'items')) {
    if (Array.isArray(input.items) && input.items.length > MAX_STATE_ITEMS) return invalid(`items must contain at most ${MAX_STATE_ITEMS} entries.`);
    const result = validateItems(input.items, options.evaluate ? 'state.items' : 'items');
    if (!result.ok) return result;
    state.items = result.value;
  }
  return { ok: true, value: state };
}

/** Validate item line arrays. @param {unknown} input Item list. @param {string} label Error label. @returns {{ok:boolean,error?:string,value?:object[]}} Normalized item lines. */
function validateItems(input, label) {
  if (!Array.isArray(input)) return invalid(`${label} must be an array.`);
  if (input.length > MAX_STATE_ITEMS) return invalid(`${label} must contain at most ${MAX_STATE_ITEMS} entries.`);
  const items = [];
  for (let index = 0; index < input.length; index += 1) {
    const line = input[index];
    const result = validateLine(line, `${label === 'items' ? 'items' : 'items'}[${index}]`);
    if (!result.ok) return result;
    items.push(result.value);
  }
  return { ok: true, value: items };
}

/** Validate an SKU and quantity pair. @param {unknown} input Item record. @param {string} label Error prefix. @returns {{ok:boolean,error?:string,value?:object}} Normalized item. */
function validateLine(input, label) {
  if (!isPlainObject(input)) return invalid(`${label} must be an object with sku and quantity.`);
  if (typeof input.sku !== 'string' || !input.sku.trim()) return invalid(`${label}.sku must be a non-empty string.`);
  if (input.sku.trim().length > MAX_SKU_LENGTH) return invalid(`${label}.sku must be at most ${MAX_SKU_LENGTH} characters.`);
  const issue = limitError(input, 'quantity', MAX_QUANTITY);
  if (issue) return invalid(`${label}.quantity exceeds the supported maximum of ${MAX_QUANTITY}.`);
  return { ok: true, value: { sku: cleanText(input.sku, MAX_SKU_LENGTH), quantity: input.quantity } };
}

/** Validate add/remove item request. @param {object} body Request body. @returns {{ok:boolean,error?:string,value?:object}} Validated item. */
function validateItemRequest(body) {
  if (!isPlainObject(body.item)) return invalid('item must contain sku and quantity.');
  const result = validateLine(body.item, 'item');
  return result.ok ? { ok: true, value: result.value } : invalid(result.error.replace(/^item\[0\]/, 'item'));
}

/** Validate updateConfig payload. @param {object} body Request body. @returns {{ok:boolean,error?:string,value?:object}} Config. */
function validateConfigRequest(body) {
  if (!isPlainObject(body.config)) return invalid('config must be an object containing maxWeightKg and/or maxBudget and/or contextNote.');
  const config = {};
  for (const [field, maximum] of [['maxWeightKg', MAX_WEIGHT_KG], ['maxBudget', MAX_BUDGET]]) {
    if (!Object.hasOwn(body.config, field)) continue;
    const message = limitError(body.config, field, maximum);
    if (message) return invalid(message);
    config[field] = body.config[field];
  }
  if (Object.hasOwn(body.config, 'contextNote')) {
    if (typeof body.config.contextNote !== 'string') return invalid('contextNote must be a string.');
    config.contextNote = cleanText(body.config.contextNote, MAX_CONTEXT_LENGTH);
  }
  return { ok: true, value: config };
}

/** Validate the full evaluate request and retain its action-specific shape. @param {unknown} body Parsed body. @returns {{ok:boolean,error?:string,value?:object}} Validated request. */
function validateEvaluateRequest(body) {
  if (!isPlainObject(body)) return invalid('Request body must be a JSON object.');
  if (typeof body.action !== 'string' || !EVALUATE_ACTIONS.has(body.action)) return invalid('action must be one of: add, remove, updateConfig, reset, quickScan.');
  const value = { action: body.action };
  const common = validateCommonFields(body, value);
  if (!common.ok) return common;
  const specific = validateActionFields(body, value);
  return specific.ok ? { ok: true, value } : specific;
}

/** Copy optional state and shift label fields. @param {object} body Request body. @param {object} value Output envelope. @returns {{ok:boolean,error?:string}} Validation status. */
function validateCommonFields(body, value) {
  if (body.shiftLabel !== undefined) {
    if (typeof body.shiftLabel !== 'string') return invalid('shiftLabel must be a string.');
    value.shiftLabel = cleanText(body.shiftLabel, MAX_SHIFT_LABEL_LENGTH);
  }
  if (body.action !== 'reset' && Object.hasOwn(body, 'state')) {
    const state = validateState(body.state, { evaluate: true });
    if (!state.ok) return state;
    value.state = state.value;
  }
  return { ok: true };
}

/** Validate fields specific to an evaluate action. @param {object} body Request body. @param {object} value Output envelope. @returns {{ok:boolean,error?:string}} Validation status. */
function validateActionFields(body, value) {
  if (body.action === 'add' || body.action === 'remove') {
    const item = validateItemRequest(body);
    if (item.ok) value.item = item.value;
    return item;
  }
  if (body.action === 'updateConfig') {
    const config = validateConfigRequest(body);
    if (config.ok) value.config = config.value;
    return config;
  }
  if (body.action === 'quickScan') {
    if (!Array.isArray(body.items)) return invalid('quickScan requires an items array of { sku, quantity } entries.');
    if (body.items.length > MAX_STATE_ITEMS) return invalid(`quickScan accepts at most ${MAX_STATE_ITEMS} item entries.`);
    const items = validateItems(body.items, 'items');
    if (items.ok) value.items = items.value;
    return items;
  }
  return { ok: true };
}

/** Validate and minimize an analyze request. @param {unknown} body Parsed body. @returns {{ok:boolean,error?:string,value?:object}} Validated context. */
function validateAnalyzeRequest(body) {
  if (!isPlainObject(body)) return invalid('Request body must be a JSON object.');
  if (!isPlainObject(body.state)) return invalid('state must be an object.');
  if (!isPlainObject(body.metrics)) return invalid('metrics must be an object.');
  if (!Array.isArray(body.alerts)) return invalid('alerts must be an array.');
  if (body.alerts.length > MAX_STATE_ITEMS) return invalid(`alerts must contain at most ${MAX_STATE_ITEMS} entries.`);
  const checked = validateState(body.state);
  if (!checked.ok) return checked;
  if (body.contextNote !== undefined && typeof body.contextNote !== 'string') return invalid('contextNote must be a string.');
  const contextNote = cleanText(body.contextNote === undefined ? checked.value.contextNote || '' : body.contextNote, MAX_CONTEXT_LENGTH);
  checked.value.contextNote = contextNote;
  return { ok: true, value: { state: checked.value, metrics: {}, alerts: [], contextNote } };
}

module.exports = { validateEvaluateRequest, validateAnalyzeRequest, validateState, isPlainObject, cleanText };
