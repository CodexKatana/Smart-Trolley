import { escapeHtml } from '../utils.js';

/** Highlight zones represented by current items. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderZones(app) {
  const active = new Set(app.state.items.map(line => app.catalog.find(item => item.sku === line.sku)?.category).filter(Boolean).map(category => category === 'Safety' ? 'Packaging' : category));
  document.querySelectorAll('.zone').forEach(zone => zone.classList.toggle('active', active.has(zone.dataset.zone)));
}

/** Render the chronological scan and action journal. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderJournal(app) {
  const list = document.getElementById('journalList');
  document.getElementById('journalCount').textContent = String(app.journal.length);
  if (!list) return;
  list.innerHTML = app.journal.length ? app.journal.slice().reverse().map(entry => `<div class="journal-entry"><strong>${escapeHtml(entry.message)}</strong><small>${escapeHtml(entry.time)} · ${escapeHtml(app.shiftLabel || 'Active shift')}</small></div>`).join('') : '<div class="journal-empty">No actions yet. Scan or add an item to begin.</div>';
}

/** Append timestamped journal records with a bounded in-memory session history. @param {object} app Shared app context. @param {string} message Journal text. @returns {void} Nothing. */
export function appendJournal(app, message) {
  const now = new Date();
  app.journal.push({ message, time: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now) });
  if (app.journal.length > 80) app.journal.shift();
  const action = classifyAction(message);
  app.journalLog.push({ timestampIso: now.toISOString(), action, details: String(message), level: /failed|error|blocked/i.test(message) ? 'error' : /unscanned|refused|hazmat/i.test(message) ? 'warning' : '' });
  if (app.journalLog.length > 500) app.journalLog.shift();
  renderJournal(app);
  const status = document.getElementById('x12-live-status');
  if (status) status.textContent = String(message);
}

function classifyAction(message) {
  if (/unscanned/i.test(message)) return 'UNSCANNED_DROP';
  if (/clean camera scan|resolve/i.test(message)) return 'RESOLVE';
  if (/quick scan/i.test(message)) return 'QUICK_SCAN';
  if (/remove/i.test(message)) return 'REMOVE';
  if (/reset|fresh pick/i.test(message)) return 'RESET';
  if (/limit|preset|context/i.test(message)) return 'APPLY_LIMITS';
  if (/dispatch/i.test(message)) return 'DISPATCH';
  if (/add|scan|live shift|rapid shelf/i.test(message)) return 'ADD';
  return 'ACTION';
}
