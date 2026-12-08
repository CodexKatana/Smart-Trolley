import { LIMITS, STORAGE_KEYS } from './constants.js';

function finite(value, fallback, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(max, parsed)) : fallback;
}

function safeText(value, fallback, maxLength = LIMITS.textLength) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  return String(value).replace(/[\u0000-\u001F\u007F-\u009F]/g, '').slice(0, maxLength) || fallback;
}

function normalizeItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const sku = safeText(item.sku, '', 64);
  const quantity = finite(item.quantity, 0, 1000000);
  if (!sku || quantity <= 0) return null;
  const unitWeightKg = finite(item.unitWeightKg, 0, 100000);
  const unitCost = finite(item.unitCost, 0, 10000000);
  return { sku, name: safeText(item.name, sku), category: safeText(item.category, 'Uncategorized', 80), hazardClass: safeText(item.hazardClass, 'Not specified', 80), quantity, unitWeightKg, unitCost, lineWeightKg: finite(item.lineWeightKg, unitWeightKg * quantity, 100000000), lineCost: finite(item.lineCost, unitCost * quantity, 100000000) };
}

function normalizeRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record) || typeof record.manifestId !== 'string') return null;
  const manifestId = safeText(record.manifestId, '', 80);
  if (!manifestId) return null;
  const items = (Array.isArray(record.items) ? record.items : []).slice(0, LIMITS.recordItems).map(normalizeItem).filter(Boolean);
  return { manifestId, shiftLabel: safeText(record.shiftLabel, 'Active pick', 80), createdAt: safeText(record.createdAt, new Date(0).toISOString(), 40), totalItems: finite(record.totalItems, items.reduce((sum, item) => sum + item.quantity, 0), 100000000), totalWeightKg: finite(record.totalWeightKg, items.reduce((sum, item) => sum + item.lineWeightKg, 0), 100000000), totalCost: finite(record.totalCost, items.reduce((sum, item) => sum + item.lineCost, 0), 100000000), status: safeText(record.status, 'DISPATCHED', 40), items };
}

/** Create safe history and preference access around injectable storage. @param {Storage|undefined} storage Storage-like object. @returns {{readHistory:Function,writeHistory:Function,readPreferences:Function,writePreferences:Function,isAvailable:Function}} Storage API. */
export function createStorage(storage) {
  let unavailable = false;
  function target() { return storage === undefined ? globalThis.localStorage : storage; }
  function readHistory() {
    try {
      const raw = target()?.getItem(STORAGE_KEYS.history) || '';
      if (raw.length > LIMITS.storageBytes) throw new Error('Stored history exceeds the size limit.');
      const rows = raw ? JSON.parse(raw) : [];
      unavailable = false;
      return Array.isArray(rows) ? rows.slice(0, LIMITS.historyRecords).map(normalizeRecord).filter(Boolean) : [];
    } catch { unavailable = true; return []; }
  }
  function writeHistory(records) {
    try { target()?.setItem(STORAGE_KEYS.history, JSON.stringify(records.slice(0, LIMITS.historyRecords).map(normalizeRecord).filter(Boolean))); unavailable = false; }
    catch { unavailable = true; }
    return !unavailable;
  }
  function readPreferences() {
    try {
      const value = JSON.parse(target()?.getItem(STORAGE_KEYS.preferences) || '{}');
      unavailable = false;
      return value && typeof value === 'object' && !Array.isArray(value) ? { shiftLabel: safeText(value.shiftLabel, '', 80), reducedMotion: value.reducedMotion === true, beepEnabled: value.beepEnabled !== false, maxWeightKg: finite(value.maxWeightKg, 100, 100000), maxBudget: finite(value.maxBudget, 1000, 10000000), contextNote: safeText(value.contextNote, '', 500) } : {};
    } catch { unavailable = true; return {}; }
  }
  function writePreferences(value) {
    const safe = { shiftLabel: safeText(value.shiftLabel, '', 80), reducedMotion: value.reducedMotion === true, beepEnabled: value.beepEnabled !== false, maxWeightKg: finite(value.maxWeightKg, 100, 100000), maxBudget: finite(value.maxBudget, 1000, 10000000), contextNote: safeText(value.contextNote, '', 500) };
    try { target()?.setItem(STORAGE_KEYS.preferences, JSON.stringify(safe)); unavailable = false; }
    catch { unavailable = true; }
    return !unavailable;
  }
  return { readHistory, writeHistory, readPreferences, writePreferences, isAvailable: () => !unavailable };
}

/** Normalize one persisted dispatch record. @param {unknown} record Candidate record. @returns {object|null} Safe record or null. */
export function validateHistoryRecord(record) { return normalizeRecord(record); }
