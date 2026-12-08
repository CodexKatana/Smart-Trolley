'use strict';

const $ = id => document.getElementById(id);
const X12_PING_INTERVAL_MS = 6000;
const X12_CLOCK_INTERVAL_MS = 30000;
const X12_MAX_STORAGE_BYTES = 1_000_000;
const X12_MAX_HISTORY_ITEMS = 100;
const X12_MAX_STORED_TEXT = 240;
const x12TimeoutHandles = new Set();
const x12IntervalHandles = new Set();
const x12FrameHandles = new Set();
const x12ObjectUrls = new Set();
const x12GlobalListenerSpecs = [];
let x12GlobalListenersBound = true;
let x12CriticalAlertSignature = '';
let cameraRequestToken = 0;
let cameraReturnFocus = null;
let manifestReturnFocus = null;
let x11ActiveExportButton = null;
let x11ActiveExportHtml = '';

/** Track a one-shot timer so reset and pagehide can release it. */
function x12SetTimeout(callback, delay, ...args) {
  let handle;
  handle = window.setTimeout(() => {
    x12TimeoutHandles.delete(handle);
    callback(...args);
  }, delay);
  x12TimeoutHandles.add(handle);
  return handle;
}
function x12ClearTimeout(handle) {
  if (handle == null) return;
  window.clearTimeout(handle);
  x12TimeoutHandles.delete(handle);
}
function x12SetInterval(callback, delay, ...args) {
  const handle = window.setInterval(callback, delay, ...args);
  x12IntervalHandles.add(handle);
  return handle;
}
function x12ClearInterval(handle) {
  if (handle == null) return;
  window.clearInterval(handle);
  x12IntervalHandles.delete(handle);
}
function x12RequestAnimationFrame(callback) {
  let handle;
  handle = window.requestAnimationFrame(time => {
    x12FrameHandles.delete(handle);
    callback(time);
  });
  x12FrameHandles.add(handle);
  return handle;
}
function x12CancelAnimationFrame(handle) {
  if (handle == null) return;
  window.cancelAnimationFrame(handle);
  x12FrameHandles.delete(handle);
}
function x12CreateObjectURL(blob) {
  const url = URL.createObjectURL(blob);
  x12ObjectUrls.add(url);
  return url;
}
function x12RevokeObjectURL(url) {
  if (!url || !x12ObjectUrls.has(url)) return;
  URL.revokeObjectURL(url);
  x12ObjectUrls.delete(url);
}
function x12AddGlobalListener(target, type, listener, options) {
  const spec = { target, type, listener, options };
  x12GlobalListenerSpecs.push(spec);
  if (x12GlobalListenersBound) target.addEventListener(type, listener, options);
  return spec;
}
function x12RemoveGlobalListeners() {
  if (!x12GlobalListenersBound) return;
  for (const spec of x12GlobalListenerSpecs) spec.target.removeEventListener(spec.type, spec.listener, spec.options);
  x12GlobalListenersBound = false;
}
function x12RestoreGlobalListeners() {
  if (x12GlobalListenersBound) return;
  for (const spec of x12GlobalListenerSpecs) spec.target.addEventListener(spec.type, spec.listener, spec.options);
  x12GlobalListenersBound = true;
}
function x12TrapFocus(event, container) {
  if (event.key !== 'Tab' || !container) return;
  const selector = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
  const focusable = [...container.querySelectorAll(selector)].filter(element =>
    !element.hidden && element.getAttribute('aria-hidden') !== 'true' && element.getClientRects().length > 0);
  if (!focusable.length) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
}
function x12CloseTopLayer() {
  const palette = $('x11-command-palette');
  const manifest = $('manifestDialog');
  const viewer = $('x10-manifest-view');
  const camera = $('liveCamDrawer');
  const tour = $('x10-tour');
  if (palette?.open) { x11ClosePalette(true); return true; }
  if (manifest?.open) { manifest.close(); return true; }
  if (viewer && !viewer.hidden) { x10CloseManifest(); return true; }
  if (camera && !camera.hidden) { closeLiveCam(); return true; }
  if (tour && !tour.hidden) { x10CloseTour(); return true; }
  if (x11ShiftMenuOpen) { x11CloseShiftMenu(true); return true; }
  return false;
}
function x12ClearTrackedTimers() {
  for (const handle of x12TimeoutHandles) window.clearTimeout(handle);
  for (const handle of x12IntervalHandles) window.clearInterval(handle);
  for (const handle of x12FrameHandles) window.cancelAnimationFrame(handle);
  x12TimeoutHandles.clear();
  x12IntervalHandles.clear();
  x12FrameHandles.clear();
  toastTimer = healthTimer = clockTimer = shiftTimer = laserTimer = null;
  x11ResetConfirmTimer = x11ExportRestoreTimer = x10ClearTimer = null;
  x10TourRaf = 0;
  x11ResetConfirmUntil = 0;
  const clearHistoryButton = $('x10-history-clear');
  if (clearHistoryButton) {
    clearHistoryButton.dataset.x10ClearState = '';
    clearHistoryButton.textContent = 'Clear History';
  }
  if (x11ActiveExportButton) {
    x11ActiveExportButton.innerHTML = x11ActiveExportHtml;
    x11ActiveExportButton.disabled = false;
    x11ActiveExportButton.removeAttribute('aria-busy');
  }
  x11ActiveExportButton = null;
  x11ActiveExportHtml = '';
  x11ExportPending = false;
  if (x11PaletteOpen) x11RenderPalette();
}
function x12RevokeAllObjectUrls() {
  for (const url of x12ObjectUrls) URL.revokeObjectURL(url);
  x12ObjectUrls.clear();
}
function x12ClearTransientWork(restartPeriodic = true) {
  if (shiftRunning) stopLiveShift('');
  closeLiveCam(false);
  x10RemoveTourListeners();
  setHidden('x10-tour', true);
  setHidden('x10-tour-ring', true);
  x12ClearTrackedTimers();
  x12RevokeAllObjectUrls();
  if (restartPeriodic && !document.hidden) x12StartPeriodicTimers();
}
function x12PagehideCleanup() {
  x12ClearTransientWork(false);
  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }
  x12RemoveGlobalListeners();
}
function x12StartPeriodicTimers() {
  if (!clockTimer) {
    updateClock();
    clockTimer = x12SetInterval(updateClock, X12_CLOCK_INTERVAL_MS);
  }
  if (!document.hidden && !healthTimer) {
    void pollApiHealth();
    healthTimer = x12SetInterval(pollApiHealth, X12_PING_INTERVAL_MS);
  }
}

const DEFAULTS = { maxWeightKg: 100, maxBudget: 1000, contextNote: '', items: [] };
const state = { ...DEFAULTS, items: [] };
let catalog = [];
let metrics = null;
let alerts = [];
let lastCompatibilityAlert = false;
let activeFilter = 'All';
let activeView = 'command';
let mutationPending = false;
let summaryPending = false;
let unscannedDrop = false;
let selectedGuidance = '';
let toastTimer;
let healthTimer = null;
let clockTimer = null;
let latencyPending = false;
let shiftRunning = false;
let shiftTimer = null;
let shiftRunToken = 0;
let cameraStream = null;
let cameraScanIndex = 0;
let beepEnabled = true;
let audioContext = null;
let laserTimer = null;
let dispatchModalState = 'closed';
let reducedMotionUserChoice = false;
let reducedMotionQuery = null;
const journal = [];
const x11JournalLog = [];
const categories = ['All', 'Mechanical', 'Electrical', 'Chemical/Hazmat', 'Packaging', 'Safety'];
const money = value => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const number = (value, digits = 2) => Number(value).toLocaleString('en-US', { maximumFractionDigits: digits });
// X12_ESCAPE_START
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
// X12_ESCAPE_END

function setText(id, value) { const element = $(id); if (element) element.textContent = value; }
function setHtml(id, value) { const element = $(id); if (element) element.innerHTML = value; }
function setValue(id, value) { const element = $(id); if (element) element.value = value; }
function setHidden(id, hidden) { const element = $(id); if (element) element.hidden = hidden; }
function on(id, eventName, handler) {
  const element = $(id);
  if (element) element.addEventListener(eventName, handler);
  return element;
}
function onSelector(selector, eventName, handler) {
  const element = document.querySelector(selector);
  if (element) element.addEventListener(eventName, handler);
  return element;
}
function delegate(id, eventName, selector, handler) {
  const container = $(id);
  if (!container || typeof handler !== 'function') return null;
  container.addEventListener(eventName, event => {
    const target = event.target instanceof Element ? event.target.closest(selector) : null;
    if (target && container.contains(target)) handler(event, target);
  });
  return container;
}
function showError(message) {
  setText('errorMessage', message);
  setHidden('errorBanner', false);
}
function clearError() { setHidden('errorBanner', true); setText('errorMessage', ''); showInlineMessage(''); }
function showToast(message) {
  const toast = $('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  x12ClearTimeout(toastTimer);
  toastTimer = x12SetTimeout(() => toast.classList.remove('show'), 2200);
}
function showInlineMessage(message = '') {
  const element = $('scanInlineMessage');
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
}
function primeAudio() {
  if (!beepEnabled) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  try {
    audioContext ||= new AudioContextClass();
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  } catch (_) { /* Audio is an optional enhancement. */ }
}
function playTone(kind = 'scan') {
  if (!beepEnabled) return;
  if (!audioContext) primeAudio();
  if (!audioContext) return;
  try {
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const now = audioContext.currentTime;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(kind === 'alert' ? 410 : 880, now);
    if (kind === 'alert') oscillator.frequency.exponentialRampToValueAtTime(280, now + .16);
    gain.gain.setValueAtTime(.0001, now);
    gain.gain.exponentialRampToValueAtTime(.06, now + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, now + (kind === 'alert' ? .19 : .11));
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(now);
    oscillator.stop(now + (kind === 'alert' ? .2 : .12));
  } catch (_) { /* Audio is optional; scanning remains available without it. */ }
}
function triggerLaserSweep() {
  const bar = $('opticalBar');
  if (!bar) return;
  bar.classList.remove('scanning');
  void bar.offsetWidth;
  bar.classList.add('scanning');
  x12ClearTimeout(laserTimer);
  laserTimer = x12SetTimeout(() => bar.classList.remove('scanning'), 950);
}
function currentState() {
  return { maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote, items: state.items.map(item => ({ ...item })) };
}
function setMutationPending(pending) {
  mutationPending = pending;
  document.querySelectorAll('.mutation').forEach(button => {
    button.disabled = pending || shiftRunning;
    if (button.dataset.idleHtml === undefined) button.dataset.idleHtml = button.innerHTML;
    if (pending) {
      button.setAttribute('aria-busy', 'true');
      if (button.dataset.busyLabel) button.textContent = button.dataset.busyLabel;
    } else {
      button.removeAttribute('aria-busy');
      button.innerHTML = button.dataset.idleHtml;
    }
  });
  document.querySelectorAll('[data-guidance], #advisorGenerate, #advisorRefresh').forEach(button => {
    button.disabled = pending || summaryPending;
    if (pending || summaryPending) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
  });
  document.querySelectorAll('.x11-shift-option, .x11-palette-option').forEach(button => { button.disabled = pending || summaryPending; });
}
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const payload = await response.json().catch(() => ({ ok: false, error: 'The server returned an unreadable response.' }));
  if (!response.ok || payload.ok === false) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}
async function evaluate(action, extra = {}, journalMessage = '') {
  if (mutationPending) return null;
  setMutationPending(true);
  clearError();
  try {
    const payload = { action, ...(action === 'reset' ? {} : { state: currentState() }), ...extra };
    const result = await api('/api/trolley/evaluate', { method: 'POST', body: JSON.stringify(payload) });
    if (!result.state || !result.metrics || !Array.isArray(result.alerts)) throw new Error('The server returned an incomplete trolley evaluation.');
    Object.assign(state, result.state);
    metrics = result.metrics;
    alerts = result.alerts;
    x10NextAction = action;
    x10EvaluationSequence += 1;
    setHidden('dispatchBlock', true);
    if (action === 'reset') {
      x12ClearTransientWork();
      unscannedDrop = false;
      setHidden('refusalBanner', true);
    }
    syncSettings();
    renderAll();
    if (journalMessage) addJournal(journalMessage);
    if (alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS') && !lastCompatibilityAlert) playTone('alert');
    lastCompatibilityAlert = alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS');
    return result;
  } catch (error) {
    if (journalMessage) addJournal(`${journalMessage} · failed`);
    throw error;
  } finally { setMutationPending(false); }
}
function syncSettings() {
  setValue('settingsWeight', state.maxWeightKg);
  setValue('settingsBudget', state.maxBudget);
  setValue('settingsContext', state.contextNote);
  setValue('advisorContext', state.contextNote);
}
function setProgress(id, percentage) {
  const bar = $(id);
  if (!bar) return;
  bar.style.width = `${Math.max(0, Math.min(100, percentage))}%`;
  bar.className = percentage > 100 ? 'danger' : percentage >= 80 ? 'warn' : '';
  const progress = $(id === 'weightProgress' ? 'weightProgressTrack' : 'budgetProgressTrack');
  progress?.setAttribute('aria-valuenow', String(Math.round(Math.max(0, Math.min(100, percentage)))));
  progress?.setAttribute('aria-valuetext', number(Math.max(0, percentage), 1) + '% utilized');
}
function renderMetrics() {
  if (!metrics) return;
  setHtml('totalItems', `${number(metrics.totalItems, 2)}<small>units</small>`);
  setText('skuCount', `${state.items.length} ${state.items.length === 1 ? 'SKU' : 'SKUs'} in trolley`);
  setText('weightValue', number(metrics.totalWeightKg, 3));
  setText('weightMax', number(state.maxWeightKg, 3));
  setText('weightPct', `${number(metrics.weightUtilizationPct, 1)}%`);
  setText('weightRemaining', `${number(metrics.remainingWeightKg, 3)} kg`);
  setProgress('weightProgress', metrics.weightUtilizationPct);
  setText('costValue', money(metrics.totalCost));
  setText('budgetMax', money(state.maxBudget));
  setText('budgetPct', `${number(metrics.budgetUtilizationPct, 1)}%`);
  setText('budgetRemaining', money(metrics.remainingBudget));
  setProgress('budgetProgress', metrics.budgetUtilizationPct);
  const badge = $('statusBadge');
  if (badge) {
    badge.textContent = metrics.status;
    badge.className = `status-badge ${metrics.status === 'WITHIN_LIMIT' ? 'status-within' : metrics.status === 'NEAR_LIMIT' ? 'status-near' : 'status-exceeded'}`;
  }
  setText('statusCaption', metrics.status === 'LIMIT_EXCEEDED' ? 'One or more configured limits exceeded.' : metrics.status === 'NEAR_LIMIT' ? 'Approaching a configured operating limit.' : 'Within configured operating limits.');
  setText('alertCount', alerts.length);
  const criticalCodes = alerts.filter(alert => alert.code === 'INCOMPATIBLE_ITEMS' || alert.severity === 'error').map(alert => alert.code);
  if (metrics.status === 'LIMIT_EXCEEDED' && !criticalCodes.includes('LIMIT_EXCEEDED')) criticalCodes.push('LIMIT_EXCEEDED');
  if (unscannedDrop) criticalCodes.push('UNSCANNED_DROP');
  const nextCriticalSignature = [...new Set(criticalCodes)].sort().join('|');
  if (nextCriticalSignature !== x12CriticalAlertSignature) {
    x12CriticalAlertSignature = nextCriticalSignature;
    setText('x12-live-alert', nextCriticalSignature ? 'Critical pick checks: ' + nextCriticalSignature.replace(/\|/g, ', ') + '.' : 'Critical pick checks cleared.');
  }
  const activeAlertCount = alerts.length + (unscannedDrop ? 1 : 0);
  setText('quickbarAlertCount', activeAlertCount);
  const quickbarAlerts = $('quickbarAlerts');
  if (quickbarAlerts) quickbarAlerts.classList.toggle('has-alerts', activeAlertCount > 0);
  const quickbar = $('quickbar');
  if (quickbar) quickbar.classList.toggle('has-alerts', activeAlertCount > 0);
  setText('alertSummary', alerts.length ? `${alerts.length} rule ${alerts.length === 1 ? 'check needs' : 'checks need'} attention.` : 'Rules are checked on every update.');
  setHtml('alertsList', alerts.length ? alerts.map(alert => `<div class="alert-item ${alert.severity === 'error' ? 'error' : 'warning'}"><span>${alert.severity === 'error' ? '!' : '△'}</span><span>${escapeHtml(alert.message)}</span></div>`).join('') : '<div class="empty-alert">✓ &nbsp; No active alerts. The pick is clear.</div>');
  renderOpticalStatus();
}
function renderOpticalStatus() {
  if (!metrics) return;
  const hazmatAlert = alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS');
  const refused = unscannedDrop || metrics.status === 'LIMIT_EXCEEDED' || hazmatAlert;
  const caution = !refused && (metrics.status === 'NEAR_LIMIT' || alerts.length > 0);
  const mode = refused ? 'alert' : caution ? 'near' : 'ready';
  const bar = $('opticalBar');
  if (bar) bar.dataset.opticalState = mode;
  setText('opticalLabel', mode === 'alert' ? 'ALERT / REFUSED' : mode === 'near' ? 'NEAR LIMIT' : 'READY / VERIFIED');
  setText('opticalSignal', mode === 'alert' ? 'HOLD' : mode === 'near' ? 'CAUTION' : 'LIVE');
  setText('opticalDetail', unscannedDrop ? 'Unscanned drop detected · dispatch hold active' : hazmatAlert ? 'Hazmat compatibility alert · verify segregation' : metrics.status === 'LIMIT_EXCEEDED' ? 'Configured trolley limit exceeded · resolve before dispatch' : caution ? 'Capacity approaching operating threshold' : 'Scan station clear · all picked items accounted for');
}
function renderItems() {
  const body = $('itemsBody');
  setText('lineCount', `${state.items.length} ${state.items.length === 1 ? 'LINE' : 'LINES'}`);
  const shiftLabel = $('shiftLabel');
  setText('tableSubtitle', `${shiftLabel?.value || 'Active trolley'} · ${state.items.length ? 'live pick list' : 'Your active pick list.'}`);
  if (!body) return;
  if (!state.items.length) {
    body.innerHTML = '<tr><td colspan="5" class="empty-row">Nothing on the trolley yet. Add your first item above.</td></tr>';
    setText('tableTotal', '—');
    return;
  }
  body.innerHTML = state.items.map((line, index) => {
    const product = catalog.find(item => item.sku === line.sku);
    if (!product) return '';
    return `<tr><td><div class="item-info"><span class="item-avatar">${escapeHtml(product.sku.slice(0, 2))}</span><div><div class="item-name" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</div><div class="item-meta">${escapeHtml(product.sku)} · <span class="category-chip">${escapeHtml(product.category)}</span> <span class="hazard-chip">${escapeHtml(product.hazardClass)}</span></div></div></div></td><td class="qty-cell"><span class="quantity-value">${number(line.quantity, 3)}</span><span class="quantity-stepper" aria-label="Quantity controls for ${escapeHtml(product.name)}"><button class="mutation" data-busy-label="…" type="button" data-item-action="decrement" data-index="${index}" aria-label="Decrease ${escapeHtml(product.name)} quantity" ${line.quantity < 2 || mutationPending || shiftRunning ? 'disabled' : ''}>−</button><button class="mutation" data-busy-label="…" type="button" data-item-action="increment" data-index="${index}" aria-label="Increase ${escapeHtml(product.name)} quantity" ${mutationPending || shiftRunning ? 'disabled' : ''}>＋</button></span></td><td class="weight-cell">${number(product.unitWeightKg * line.quantity, 3)} kg</td><td class="cost-cell">${money(product.unitCost * line.quantity)}</td><td><button class="remove-button mutation" data-busy-label="…" type="button" data-item-action="remove" data-index="${index}" aria-label="Remove ${escapeHtml(product.name)}" ${mutationPending || shiftRunning ? 'disabled aria-busy="true"' : ''}>×</button></td></tr>`;
  }).join('');
  setText('tableTotal', metrics ? `${number(metrics.totalItems, 2)} units · ${number(metrics.totalWeightKg, 3)} kg · ${money(metrics.totalCost)}` : '—');
}
function renderCatalog() {
  const grid = $('catalogGrid');
  if (!grid) return;
  const query = ($('catalogSearch')?.value || '').trim().toLowerCase();
  const filtered = catalog.filter(item => (activeFilter === 'All' || item.category === activeFilter) && `${item.sku} ${item.name} ${item.category} ${item.hazardClass}`.toLowerCase().includes(query));
  grid.innerHTML = filtered.length ? filtered.map(item => `<article class="panel catalog-card"><div class="catalog-card-top"><span class="category-chip">${escapeHtml(item.category)}</span><span class="sku-code">${escapeHtml(item.sku)}</span></div><h2>${escapeHtml(item.name)}</h2><div class="catalog-specs"><span><small>UNIT WEIGHT</small><b>${number(item.unitWeightKg, 3)} kg</b></span><span><small>UNIT COST</small><b>${money(item.unitCost)}</b></span><span><small>HAZARD CLASS</small><b class="hazard-chip">${escapeHtml(item.hazardClass)}</b></span></div><button class="button primary catalog-add mutation" data-busy-label="Adding…" type="button" data-sku="${escapeHtml(item.sku)}" ${mutationPending ? 'disabled aria-busy="true"' : ''}>＋ Add 1 to Trolley</button></article>`).join('') : '<div class="panel no-results">No products match those filters.</div>';
  document.querySelectorAll('.filter-pill').forEach(pill => pill.classList.toggle('active', pill.dataset.category === activeFilter));
}
function renderShelf() {
  const grid = $('rapidShelfGrid');
  if (!grid) return;
  grid.innerHTML = catalog.map(item => `<button class="rapid-shelf-card mutation" data-sku="${escapeHtml(item.sku)}" data-busy-label="Scanning…" type="button" aria-label="Quick scan ${escapeHtml(item.sku)} ${escapeHtml(item.name)}" ${mutationPending || shiftRunning ? 'disabled' : ''}><span class="shelf-sku">${escapeHtml(item.sku)}</span><span class="shelf-name">${escapeHtml(item.name)}</span><span class="shelf-meta">${number(item.unitWeightKg, 3)} kg · ${money(item.unitCost)} · <span class="shelf-hazard">${escapeHtml(item.hazardClass)}</span></span></button>`).join('');
}
function renderZones() {
  const active = new Set();
  for (const line of state.items) {
    const product = catalog.find(item => item.sku === line.sku);
    if (!product) continue;
    active.add(product.category === 'Safety' ? 'Packaging' : product.category);
  }
  document.querySelectorAll('.zone').forEach(zone => zone.classList.toggle('active', active.has(zone.dataset.zone)));
}
function renderJournal() {
  setText('journalCount', journal.length);
  const list = $('journalList');
  if (!list) return;
  const shiftLabel = $('shiftLabel');
  list.innerHTML = journal.length ? journal.slice().reverse().map(entry => `<div class="journal-entry"><strong>${escapeHtml(entry.message)}</strong><small>${escapeHtml(entry.time)} · ${escapeHtml(shiftLabel?.value || 'Active shift')}</small></div>`).join('') : '<div class="journal-empty">No actions yet. Scan or add an item to begin.</div>';
}
function renderAll() {
  if (!metrics) return;
  renderMetrics();
  renderItems();
  renderZones();
  renderCatalog();
  renderShelf();
  renderJournal();
  if (mutationPending) setMutationPending(true);
  x10Refresh({ state: currentState(), metrics: metrics, alerts: alerts, action: x10NextAction, sequence: x10EvaluationSequence });
}
function addJournal(message) {
  const now = new Date();
  journal.push({ message, time: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now) });
  if (journal.length > 80) journal.shift();
  x11JournalLog.push({ timestampIso: now.toISOString(), action: x11JournalAction(message), details: String(message), level: /failed|error|blocked/i.test(message) ? 'error' : /unscanned|refused|hazmat/i.test(message) ? 'warning' : '' });
  if (x11JournalLog.length > 500) x11JournalLog.shift();
  renderJournal();
  setText('x12-live-status', String(message));
}
function showView(name) {
  const active = $(`view-${name}`);
  if (!active) return;
  activeView = name;
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === active.id));
  document.querySelectorAll('.nav-link').forEach(button => { const selected = button.dataset.view === name; button.classList.toggle('active', selected); if (selected) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); });
  setText('viewCrumb', active.dataset.title || 'Operations');
  closeDrawer();
  window.scrollTo({ top: 0, behavior: x11MotionReduced() ? 'auto' : 'smooth' });
}
function closeDrawer() {
  const sidebar = $('sidebar'), shade = $('drawerShade'), toggle = $('sidebarToggle');
  if (sidebar) sidebar.classList.remove('open');
  if (shade) shade.classList.remove('visible');
  if (toggle) {
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open navigation');
  }
}
async function loadCatalog() {
  const response = await api('/api/catalog');
  if (!Array.isArray(response.catalog)) throw new Error('The server returned an invalid SKU catalog.');
  catalog = response.catalog;
  setText('catalogCount', `${catalog.length} SKUs SYNCED`);
  setText('catalogHeadingCount', `${catalog.length} PRODUCTS`);
  const select = $('skuSelect');
  if (select) select.innerHTML = '<option value="">Choose a product…</option>' + catalog.map(item => `<option value="${escapeHtml(item.sku)}">${escapeHtml(item.sku)} — ${escapeHtml(item.name)} · ${escapeHtml(item.category)} · ${number(item.unitWeightKg, 3)} kg · ${money(item.unitCost)} · ${escapeHtml(item.hazardClass)}</option>`).join('');
  const filters = $('categoryFilters');
  if (filters) filters.innerHTML = categories.map(category => `<button type="button" class="filter-pill ${category === activeFilter ? 'active' : ''}" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join('');
  renderCatalog();
  renderProductPreview();
}
function renderProductPreview() {
  const preview = $('selectedProduct');
  if (!preview) return;
  const sku = ($('manualSku')?.value || '').trim() || ($('skuSelect')?.value || '');
  const product = catalog.find(item => item.sku === sku);
  preview.innerHTML = product ? `<span class="preview-name">${escapeHtml(product.name)} · ${escapeHtml(product.category)}</span><span class="preview-stats">${number(product.unitWeightKg, 3)} kg · ${money(product.unitCost)} · ${escapeHtml(product.hazardClass)}</span>` : 'Select a SKU to see its details.';
}
async function runQuickScan() {
  if (mutationPending || shiftRunning) return;
  const scanItems = [{ sku: 'MTR-075', quantity: 1 }, { sku: 'CLN-ALK5', quantity: 2 }, { sku: 'BOX-4040', quantity: 4 }, { sku: 'PPE-NITR', quantity: 6 }];
  try {
    const result = await evaluate('quickScan', { items: scanItems }, `Quick scan loaded ${scanItems.length} demo SKUs`);
    if (!result) return;
    if (unscannedDrop) {
      unscannedDrop = false;
      setHidden('refusalBanner', true);
      renderAll();
    }
    triggerLaserSweep();
    playTone();
    showToast('Quick Scan loaded. Review the active rule checks.');
  } catch (error) { showError(error.message); }
}
function setLiveShiftButton(running) {
  const button = $('runLiveShiftButton');
  if (!button) return;
  button.textContent = running ? 'Stop Live Shift ⏹' : 'Run Live Shift ▶';
  button.setAttribute('aria-pressed', String(running));
  button.classList.toggle('stop-live-shift', running);
}
function stopLiveShift(message = 'Live Shift stopped.') {
  if (!shiftRunning) return;
  shiftRunToken += 1;
  x12ClearTimeout(shiftTimer);
  shiftTimer = null;
  shiftRunning = false;
  setLiveShiftButton(false);
  setMutationPending(mutationPending);
  if (message) showToast(message);
}
function runLiveShift() {
  if (shiftRunning) { stopLiveShift('Live Shift stopped.'); return; }
  if (mutationPending || catalog.length < 3) { showError('Live Shift is unavailable until the catalog and trolley service are ready.'); return; }
  const skuSequence = ['MTR-075', 'BRG-6205', 'CLN-ALK5'];
  const sequence = skuSequence.map(sku => catalog.find(item => item.sku === sku)).filter(Boolean);
  if (sequence.length !== 3) { showError('Live Shift could not find its demo SKUs in the catalog.'); return; }
  shiftRunning = true;
  const token = ++shiftRunToken;
  setLiveShiftButton(true);
  setMutationPending(false);
  addJournal('Live Shift simulation started');
  let index = 0;
  const next = async () => {
    if (!shiftRunning || token !== shiftRunToken) return;
    const product = sequence[index];
    try {
      const result = await evaluate('add', { item: { sku: product.sku, quantity: 1 } }, `Live Shift scan · ${product.sku}`);
      if (!result || token !== shiftRunToken) return;
      triggerLaserSweep();
      playTone();
      index += 1;
      if (index >= sequence.length) {
        stopLiveShift('Live Shift sequence complete. Review the hazmat rule check.');
        addJournal('Live Shift simulation completed');
        return;
      }
      shiftTimer = x12SetTimeout(next, 1200);
    } catch (error) {
      showError(error.message);
      stopLiveShift('Live Shift stopped after an API error.');
    }
  };
  next();
}
async function openLiveCam() {
  const drawer = $('liveCamDrawer'), shade = $('liveCamShade'), button = $('liveCamButton');
  if (!drawer || !shade || !drawer.hidden) return;
  const requestToken = ++cameraRequestToken;
  cameraReturnFocus = button;
  setHidden('liveCamDrawer', false);
  setHidden('liveCamShade', false);
  button?.setAttribute('aria-expanded', 'true');
  $('closeLiveCamButton')?.focus();
  setText('liveCamStatus', 'Requesting camera access…');
  addJournal('Live Cam opened');
  const video = $('liveCamVideo');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable in this browser context.');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (requestToken !== cameraRequestToken || drawer.hidden) { stream.getTracks().forEach(track => track.stop()); return; }
    cameraStream = stream;
    if (video) { video.srcObject = cameraStream; video.hidden = false; }
    setHidden('liveCamSimulator', true);
    setText('liveCamMode', 'Live camera');
    setText('liveCamStatus', 'Camera connected. Use Scan Detected Part to verify the next catalog item.');
  } catch (error) {
    if (requestToken !== cameraRequestToken || drawer.hidden) return;
    cameraStream?.getTracks().forEach(track => track.stop());
    cameraStream = null;
    if (video) { video.srcObject = null; video.hidden = true; }
    setHidden('liveCamSimulator', false);
    setText('liveCamMode', 'Simulator mode');
    setText('liveCamStatus', `Camera unavailable; the scan simulator is ready. ${error.name === 'NotAllowedError' ? 'Camera permission was declined.' : ''}`.trim());
  }
  $('closeLiveCamButton')?.focus();
}
function closeLiveCam(returnFocus = true) {
  const wasOpen = !$('liveCamDrawer')?.hidden;
  cameraRequestToken += 1;
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;
  const video = $('liveCamVideo');
  if (video) { video.pause?.(); video.srcObject = null; video.hidden = true; }
  setHidden('liveCamDrawer', true);
  setHidden('liveCamShade', true);
  $('liveCamButton')?.setAttribute('aria-expanded', 'false');
  if (wasOpen && returnFocus && cameraReturnFocus?.isConnected) cameraReturnFocus.focus();
  cameraReturnFocus = null;
  setText('liveCamStatus', 'Camera is ready for a scan.');
}
async function scanDetectedPart() {
  if (mutationPending || shiftRunning || !catalog.length) return;
  const product = catalog[cameraScanIndex % catalog.length];
  cameraScanIndex += 1;
  try {
    const result = await evaluate('add', { item: { sku: product.sku, quantity: 1 } }, `Live Cam verified · ${product.sku}`);
    if (!result) return;
    if (unscannedDrop) { unscannedDrop = false; setHidden('refusalBanner', true); renderAll(); }
    setText('liveCamStatus', `Verified ${product.sku} · ${product.name}`);
    triggerLaserSweep();
    playTone();
    showToast(`${product.sku} verified by scanner.`);
  } catch (error) { setText('liveCamStatus', error.message); showError(error.message); }
}
async function generatePickSlip() {
  if (mutationPending || shiftRunning || !metrics) return;
  try {
    const result = await evaluate('updateConfig', { config: { maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote } }, 'Generated pick slip');
    if (!result) return;
    const stamp = new Date();
    const lines = [
      'SMART-TROLLEY · INDUSTRIES PICK SLIP',
      `Shift / trolley: ${$('shiftLabel')?.value.trim() || 'Active pick'}`,
      `Generated: ${stamp.toLocaleString()}`,
      `Total items: ${number(metrics.totalItems, 2)} units`,
      `Total weight: ${number(metrics.totalWeightKg, 3)} kg / ${number(state.maxWeightKg, 3)} kg`,
      `Total cost: ${money(metrics.totalCost)} / ${money(state.maxBudget)}`,
      `Status: ${metrics.status}`,
      `Alerts: ${alerts.length ? alerts.map(alert => alert.message).join(' | ') : 'None'}`,
      '',
      'ITEMS'
    ];
    state.items.forEach(line => {
      const product = catalog.find(item => item.sku === line.sku);
      if (product) lines.push(`${line.sku} | ${product.name} | ${line.quantity} unit(s) | ${number(product.unitWeightKg * line.quantity, 3)} kg | ${money(product.unitCost * line.quantity)}`);
    });
    const blob = new Blob([`${lines.join('\n')}\n`], { type: 'text/plain;charset=utf-8' });
    const url = x12CreateObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `smart-trolley-pick-slip-${stamp.toISOString().slice(0, 10)}.txt`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    x12SetTimeout(() => x12RevokeObjectURL(url), 0);
    showToast('Pick Slip downloaded.');
  } catch (error) { showError(error.message); }
}
function dispatchBlock(reason) {
  setText('dispatchBlockReason', reason);
  setHidden('dispatchBlock', false);
  $('dispatchBlock')?.scrollIntoView({ behavior: x11MotionReduced() ? 'auto' : 'smooth', block: 'center' });
}
function dispatchReason() {
  return unscannedDrop ? 'Resolve the unscanned item refusal with a clean camera scan before dispatch.' : metrics?.totalItems === 0 ? 'The trolley is empty. Add and verify items before dispatching this pick.' : metrics?.status === 'LIMIT_EXCEEDED' ? 'The trolley exceeds its configured weight or budget limit. Rebalance the pick before dispatch.' : '';
}
function fillManifest() {
  setText('manifestShift', $('shiftLabel')?.value || 'Active pick');
  setText('manifestItems', `${number(metrics.totalItems, 2)} units`);
  setText('manifestWeight', `${number(metrics.totalWeightKg, 3)} kg`);
  setText('manifestCost', money(metrics.totalCost));
  setText('manifestStatus', metrics.status);
}
async function generateAdvice() {
  if (summaryPending || mutationPending || !metrics) return;
  summaryPending = true;
  const buttons = [ $('advisorGenerate'), $('advisorRefresh') ].filter(Boolean);
  const guidanceButtons = [...document.querySelectorAll('[data-guidance]')];
  buttons.forEach(button => {
    if (button.dataset.idleHtml === undefined) button.dataset.idleHtml = button.innerHTML;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  });
  const generate = $('advisorGenerate'), refresh = $('advisorRefresh');
  if (generate) generate.textContent = 'Generating…';
  if (refresh) refresh.textContent = 'Refreshing…';
  guidanceButtons.forEach(button => { button.disabled = true; button.setAttribute('aria-busy', 'true'); });
  setText('advisorText', 'Reviewing limits, active alerts and the current pick…');
  setText('advisorSource', 'ANALYZING TROLLEY');
  clearError();
  try {
    const response = await api('/api/trolley/analyze', { method: 'POST', body: JSON.stringify({ state: currentState(), metrics, alerts, contextNote: state.contextNote }) });
    setText('advisorText', response.recommendation || 'The operations service returned no recommendation.');
    setText('advisorSource', response.source === 'fallback' ? 'RULE-BASED RECOMMENDATION' : 'AI OPERATIONAL RECOMMENDATION');
    addJournal('Generated an operational recommendation');
  } catch (error) {
    showError(error.message);
    setText('advisorSource', 'SUMMARY UNAVAILABLE');
    setText('advisorText', 'The recommendation could not be loaded. Check the alert banner and try again.');
  } finally {
    summaryPending = false;
    buttons.forEach(button => { button.innerHTML = button.dataset.idleHtml; button.disabled = mutationPending; if (mutationPending) button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy'); });
    guidanceButtons.forEach(button => { button.disabled = mutationPending; if (mutationPending) button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy'); });
  }
}
function updateClock() {
  setText('clockText', new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()));
  setText('sessionDate', new Intl.DateTimeFormat(undefined, { month: 'short', day: '2-digit' }).format(new Date()).toUpperCase());
}
function setConnection(connected) {
  const connection = $('connection');
  if (connection) {
    connection.innerHTML = `<i></i> API ${connected ? 'CONNECTED' : 'OFFLINE'}`;
    connection.classList.toggle('connected', connected);
    connection.classList.toggle('disconnected', !connected);
  }
  const live = document.querySelector('.sidebar-live b');
  if (live) live.textContent = connected ? 'API CONNECTED' : 'API OFFLINE';
  const description = document.querySelector('.sidebar-live small');
  if (description) description.textContent = connected ? 'Operations service online' : 'Cannot reach operations service';
}
async function pollApiHealth() {
  if (latencyPending) return;
  latencyPending = true;
  const readout = document.querySelector('.latency-readout');
  const started = performance.now();
  try {
    const response = await api('/api/health', { method: 'GET' });
    const elapsed = Math.round(performance.now() - started);
    setText('apiLatency', `${elapsed} ms`);
    setText('apiLatencyState', response.status === 'healthy' ? 'Healthy' : 'Responding');
    readout?.setAttribute('data-state', elapsed >= 800 ? 'slow' : 'online');
    setConnection(response.status === 'healthy');
  } catch (error) {
    setText('apiLatency', '— ms');
    setText('apiLatencyState', 'Unavailable');
    readout?.setAttribute('data-state', 'offline');
    setConnection(false);
  } finally { latencyPending = false; }
}

// Static controls use null-safe bindings; dynamic rows and cards use delegated handlers.
x12AddGlobalListener(document, 'pointerdown', event => { if (event.target instanceof Element && event.target.closest('button')) primeAudio(); }, true);
x12AddGlobalListener(document, 'keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof Element && event.target.closest('button, input')) primeAudio(); }, true);
delegate('sidebar', 'click', '.nav-link', (_event, button) => showView(button.dataset.view));
onSelector('.brand', 'click', event => { event.preventDefault(); showView('command'); });
delegate('itemsBody', 'click', '.mutation[data-item-action]', async (_event, button) => {
  if (mutationPending || button.disabled) return;
  const item = state.items[Number(button.dataset.index)];
  if (!item) return;
  const action = button.dataset.itemAction;
  const quantity = action === 'remove' ? item.quantity : 1;
  const operation = action === 'increment' ? 'add' : 'remove';
  try {
    const result = await evaluate(operation, { item: { sku: item.sku, quantity } }, action === 'increment' ? `Added 1 × ${item.sku} by quantity control` : action === 'decrement' ? `Removed 1 × ${item.sku} by quantity control` : `Removed ${item.quantity} × ${item.sku}`);
    if (result) { triggerLaserSweep(); playTone(); showToast(action === 'increment' ? 'Quantity increased.' : action === 'decrement' ? 'Quantity decreased.' : 'Item removed from trolley.'); }
  } catch (error) { showError(error.message); }
});
delegate('catalogGrid', 'click', '.catalog-add', async (_event, button) => {
  if (mutationPending || button.disabled) return;
  const sku = button.dataset.sku;
  try {
    const result = await evaluate('add', { item: { sku, quantity: 1 } }, `Added 1 × ${sku} from catalog`);
    if (result) { triggerLaserSweep(); playTone(); showToast('Added to active trolley.'); }
  } catch (error) { showError(error.message); }
});
delegate('rapidShelfGrid', 'click', '.rapid-shelf-card', async (_event, button) => {
  if (mutationPending || button.disabled) return;
  const sku = button.dataset.sku;
  if (!sku) return;
  try {
    const result = await evaluate('add', { item: { sku, quantity: 1 } }, `Rapid shelf scan · ${sku}`);
    if (result) { triggerLaserSweep(); playTone(); showToast(`${sku} scanned onto the trolley.`); }
  } catch (error) { showError(error.message); }
});
delegate('categoryFilters', 'click', '.filter-pill', (_event, button) => {
  activeFilter = button.dataset.category || 'All';
  renderCatalog();
});
delegate('view-advisor', 'click', '[data-guidance]', async (_event, button) => {
  if (!button.matches('[data-guidance]') || summaryPending || mutationPending) return;
  selectedGuidance = button.dataset.guidance || '';
  document.querySelectorAll('[data-guidance]').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
  const prefix = `${selectedGuidance}. `;
  state.contextNote = `${prefix}${state.contextNote.replace(/^(Check hazmat & safety compliance|Optimize remaining weight capacity|Budget & cost review|Generate shift handover brief)\.\s*/i, '')}`.trim();
  setValue('advisorContext', state.contextNote);
  setValue('settingsContext', state.contextNote);
  showToast('Guidance focus added. Generating recommendation…');
  await generateAdvice();
});
x12AddGlobalListener(document, 'toggle', event => {
  const details = event.target;
  if (!(details instanceof HTMLDetailsElement) || !details.matches('.sop-item')) return;
  const indicator = details.querySelector('summary>i');
  if (indicator) indicator.textContent = details.open ? '−' : '＋';
  const summary = details.querySelector('summary');
  if (summary) summary.setAttribute('aria-expanded', String(details.open));
}, true);

x12AddGlobalListener(window, 'resize', () => {
  if (window.matchMedia('(max-width: 1080px)').matches) {
    $('sidebar')?.classList.remove('collapsed');
    document.body.classList.remove('sidebar-collapsed');
  }
  closeDrawer();
});
on('sidebarToggle', 'click', () => {
  const sidebar = $('sidebar'), shade = $('drawerShade'), toggle = $('sidebarToggle');
  if (!sidebar || !toggle) return;
  if (window.matchMedia('(max-width: 1080px)').matches) {
    const open = sidebar.classList.toggle('open');
    shade?.classList.toggle('visible', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  } else {
    const collapsed = sidebar.classList.toggle('collapsed');
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? 'Expand navigation' : 'Collapse navigation');
  }
});
on('drawerShade', 'click', closeDrawer);
x12AddGlobalListener(document, 'keydown', event => { if (event.key === 'Escape' && !x12CloseTopLayer()) closeDrawer(); });
on('skuSelect', 'change', () => { setValue('manualSku', ''); renderProductPreview(); });
on('manualSku', 'input', () => { renderProductPreview(); showInlineMessage(''); });
on('quantity', 'input', () => showInlineMessage(''));
async function manualAdd() {
  if (mutationPending || shiftRunning) return;
  const sku = ($('manualSku')?.value || '').trim() || ($('skuSelect')?.value || '');
  const quantityValue = $('quantity')?.value ?? '';
  const quantity = quantityValue === '' ? NaN : Number(quantityValue);
  try {
    const result = await evaluate('add', { item: { sku, quantity } }, `Scanned ${quantity} × ${sku || 'empty SKU'}`);
    if (!result) return;
    showInlineMessage('');
    setValue('manualSku', '');
    setValue('quantity', '1');
    renderProductPreview();
    triggerLaserSweep();
    playTone();
    showToast('Item added and trolley recalculated.');
  } catch (error) { showInlineMessage(error.message); showError(error.message); }
}
on('addButton', 'click', manualAdd);
['manualSku', 'quantity'].forEach(id => on(id, 'keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); manualAdd(); }
}));
on('quickScanButton', 'click', runQuickScan);
on('quickbarScan', 'click', runQuickScan);
on('runLiveShiftButton', 'click', runLiveShift);
on('liveCamButton', 'click', openLiveCam);
on('liveCamDrawer', 'keydown', event => x12TrapFocus(event, $('liveCamDrawer')));
on('manifestDialog', 'keydown', event => x12TrapFocus(event, $('manifestDialog')));
onSelector('.skip-link', 'click', () => $('main-content')?.focus());
on('closeLiveCamButton', 'click', closeLiveCam);
on('liveCamShade', 'click', closeLiveCam);
on('scanDetectedPartButton', 'click', scanDetectedPart);
on('pickSlipButton', 'click', generatePickSlip);
on('beepToggleButton', 'click', event => {
  beepEnabled = !beepEnabled;
  event.currentTarget.setAttribute('aria-pressed', String(beepEnabled));
  event.currentTarget.classList.toggle('beep-on', beepEnabled);
  event.currentTarget.classList.toggle('beep-off', !beepEnabled);
  event.currentTarget.innerHTML = beepEnabled ? 'Beep: ON <span>♫</span>' : 'Beep: OFF <span>♪</span>';
  if (beepEnabled) playTone();
});
on('unscannedButton', 'click', () => {
  if (unscannedDrop || mutationPending || shiftRunning) return;
  unscannedDrop = true;
  setHidden('refusalBanner', false);
  setHidden('dispatchBlock', true);
  addJournal('Unscanned item refused');
  renderMetrics();
  renderMetrics();
  playTone('alert');
  showToast('Optical camera bar refused an unscanned item.');
});
on('resolveScanButton', 'click', async () => {
  if (mutationPending) return;
  const manual = ($('manualSku')?.value || '').trim();
  const selected = $('skuSelect')?.value || '';
  const item = catalog.find(product => product.sku === manual) || catalog.find(product => product.sku === selected) || catalog[0];
  if (!item) { showError('Catalog is unavailable. Load a valid SKU before resolving the refusal.'); return; }
  const typedQuantity = Number($('quantity')?.value ?? 1);
  const quantity = Number.isFinite(typedQuantity) && typedQuantity > 0 ? typedQuantity : 1;
  try {
    const result = await evaluate('add', { item: { sku: item.sku, quantity } }, `Clean camera scan verified ${quantity} × ${item.sku}`);
    if (!result) return;
    unscannedDrop = false;
    setHidden('refusalBanner', true);
    setValue('manualSku', '');
    setValue('skuSelect', item.sku);
    setValue('quantity', '1');
    renderProductPreview();
    renderAll();
    triggerLaserSweep();
    playTone();
    showToast('Refusal resolved. Item scanned and verified.');
  } catch (error) { showError(error.message); }
});
on('dispatchButton', 'click', async () => {
  if (mutationPending || shiftRunning) return;
  addJournal('Dispatch check requested');
  try {
    const live = await evaluate('updateConfig', { config: { maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote } });
    if (!live) return;
    const reason = dispatchReason();
    if (reason) { dispatchBlock(reason); return; }
    x11PendingDispatch = x10Snapshot();
    fillManifest();
    x10RenderDispatchExtras(x11PendingDispatch,'PRE-DISPATCH');
    dispatchModalState = 'preview';
    setText('manifestEyebrow','DISPATCH CONTROL · VERIFY LIVE STATE');
    setText('manifestTitle','Confirm dispatch');
    setText('manifestSubtitle','Review the captured pick snapshot, then confirm dispatch to save its manifest.');
    setHidden('cancelDispatchButton',false);
    setHidden('confirmDispatchButton',false);
    setHidden('freshPickButton',true);
    manifestReturnFocus = $('dispatchButton');
    const manifestDialog = $('manifestDialog');
    manifestDialog?.showModal();
    manifestDialog?.querySelector('.modal-close')?.focus();
    addJournal('Dispatch manifest preview opened');
  } catch (error) { showError(error.message); }
});
on('confirmDispatchButton', 'click', async () => {
  if (mutationPending || shiftRunning || dispatchModalState !== 'preview') return;
  const button = $('confirmDispatchButton');
  if (button) { button.disabled = true; button.setAttribute('aria-busy','true'); button.textContent = 'Dispatching…'; }
  try {
    const live = await evaluate('updateConfig', { config: { maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote } });
    if (!live) return;
    const reason = dispatchReason();
    if (reason) {
      $('manifestDialog')?.close();
      dispatchModalState = 'closed';
      x11PendingDispatch = null;
      dispatchBlock(reason);
      return;
    }
    const record = x10RecordDispatch(x11PendingDispatch || x10Snapshot());
    if (!record) throw new Error('The dispatch manifest snapshot could not be saved.');
    x10RenderDispatchExtras(record,'DISPATCHED');
    dispatchModalState = 'dispatched';
    setText('manifestEyebrow', 'DISPATCH CONTROL · MANIFEST READY');
    setText('manifestTitle', 'Pick Dispatched — Manifest Ready');
    setText('manifestSubtitle', 'The live trolley state was verified. Save or review this manifest, then start a fresh pick when ready.');
    setHidden('cancelDispatchButton', true);
    setHidden('confirmDispatchButton', true);
    setHidden('freshPickButton', false);
    addJournal('Pick dispatched · manifest ready');
    showToast('Pick dispatched. Manifest ready.');
  } catch (error) { showError(error.message); }
  finally {
    if (button) { button.disabled = false; button.removeAttribute('aria-busy'); if (dispatchModalState === 'preview') button.innerHTML = 'Confirm dispatch <span>↗</span>'; }
  }
});
on('manifestDialog', 'close', () => {
  if (dispatchModalState === 'preview') {
    addJournal('Dispatch confirmation cancelled');
    setHidden('x10-dispatch-extras',true);
  }
  dispatchModalState = 'closed';
  x11PendingDispatch = null;
  if (manifestReturnFocus?.isConnected) manifestReturnFocus.focus();
  manifestReturnFocus = null;
});
on('freshPickButton', 'click', async () => {
  if (mutationPending) return;
  try {
    const result = await evaluate('reset', {}, 'Started a fresh pick');
    if (result) {
      $('manifestDialog')?.close();
      setText('advisorText', 'Fresh pick started. Add items to generate a new operational recommendation.');
      setHidden('x10-dispatch-extras', true);
      setText('advisorSource', 'READY WHEN YOU ARE');
      showToast('Fresh pick started.');
    }
  } catch (error) { showError(error.message); }
});
on('dismissDispatchBlock', 'click', () => setHidden('dispatchBlock', true));
async function resetTrolley(message = 'Reset trolley to default limits') {
  if (mutationPending) return;
  try {
    const result = await evaluate('reset', {}, message);
    if (result) {
      setText('advisorText', 'Trolley reset. Generate a new shift recommendation when items are added.');
      setText('advisorSource', 'READY WHEN YOU ARE');
      showToast('Trolley reset to default limits.');
    }
  } catch (error) { showError(error.message); }
}
on('resetButton', 'click', () => resetTrolley());
on('settingsReset', 'click', () => resetTrolley());
on('settingsForm', 'submit', async event => {
  event.preventDefault();
  if (mutationPending) return;
  const config = {
    maxWeightKg: Number($('settingsWeight')?.value),
    maxBudget: Number($('settingsBudget')?.value),
    contextNote: $('settingsContext')?.value ?? ''
  };
  const shiftLabel = ($('settingsShift')?.value || '').trim();
  setConfigValidation('');
  try {
    const result = await evaluate('updateConfig', { config, shiftLabel }, 'Applied limits and shift context');
    if (result) {
      setValue('shiftLabel', shiftLabel);
      setValue('settingsShift', shiftLabel);
      setValue('advisorContext', state.contextNote);
      renderItems();
      renderJournal();
      showToast('Limits and context applied.');
    }
  } catch (error) { setConfigValidation(error.message); showError(error.message); }
});
for (const id of ['settingsWeight', 'settingsBudget', 'settingsShift', 'settingsContext']) on(id, 'input', () => setConfigValidation(''));
on('shiftLabel', 'input', () => { setValue('settingsShift', $('shiftLabel')?.value || ''); renderItems(); renderJournal(); });
on('settingsShift', 'input', () => { setValue('shiftLabel', $('settingsShift')?.value || ''); renderItems(); renderJournal(); });
on('settingsContext', 'input', () => {
  state.contextNote = $('settingsContext')?.value || '';
  setValue('advisorContext', state.contextNote);
});
on('advisorContext', 'input', () => {
  state.contextNote = $('advisorContext')?.value || '';
  setValue('settingsContext', state.contextNote);
});
on('advisorGenerate', 'click', generateAdvice);
on('advisorRefresh', 'click', generateAdvice);
on('quickbarAlerts', 'click', () => {
  showView('command');
  x12RequestAnimationFrame(() => $('activeAlerts')?.scrollIntoView({ behavior: x11MotionReduced() ? 'auto' : 'smooth', block: 'center' }));
});
on('catalogSearch', 'input', renderCatalog);
on('dismissError', 'click', clearError);
function applyReducedMotion(reduced) {
  document.body.classList.toggle('reduced-motion', reduced);
  const toggle = $('reducedMotion');
  if (toggle) toggle.checked = reduced;
}
on('reducedMotion', 'change', event => {
  reducedMotionUserChoice = true;
  applyReducedMotion(event.target.checked);
});
reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
applyReducedMotion(Boolean(reducedMotionQuery?.matches));
if (reducedMotionQuery?.addEventListener) x12AddGlobalListener(reducedMotionQuery, 'change', event => { if (!reducedMotionUserChoice) applyReducedMotion(event.matches); });
function syncSopStates() {
  document.querySelectorAll('.sop-item').forEach(details => {
    const summary = details.querySelector('summary');
    const indicator = details.querySelector('summary>i');
    summary?.setAttribute('aria-expanded', String(details.open));
    if (indicator) indicator.textContent = details.open ? '−' : '＋';
  });
}

async function start() {
  x12StartPeriodicTimers();
  syncSopStates();
  showView(activeView);
  try {
    await loadCatalog();
    // Startup uses a no-item reset request, never an empty add request.
    await evaluate('reset', {}, 'Session ready');
    x10Refresh({ state: currentState(), metrics: metrics, alerts: alerts, action: 'initial', sequence: x10EvaluationSequence });
    setConnection(true);
  } catch (error) {
    setConnection(false);
    showError(`Could not connect to the Smart-Trolley API: ${error.message}`);
    setText('catalogCount', 'CATALOG UNAVAILABLE');
  }
  if (!document.hidden && !healthTimer) { void pollApiHealth(); healthTimer = x12SetInterval(pollApiHealth, X12_PING_INTERVAL_MS); }
}
x12AddGlobalListener(document, 'visibilitychange', () => {
  if (document.hidden) { x12ClearInterval(healthTimer); healthTimer = null; }
  else if (!healthTimer) { void pollApiHealth(); healthTimer = x12SetInterval(pollApiHealth, X12_PING_INTERVAL_MS); }
});
window.addEventListener('pagehide', x12PagehideCleanup);
window.addEventListener('pageshow', event => {
  if (event.persisted) { x12RestoreGlobalListeners(); x12StartPeriodicTimers(); }
});
start();
// ===== ST v11 FINAL UPGRADES =====
// X11_PALETTE_REGISTRY_START
var X11_PALETTE_REGISTRY = [
  {group:'Navigation',label:'01 Command Center',kind:'navigation',view:'command',description:'Live pick KPIs, scan controls, alerts and dispatch.',keywords:'home active trolley overview'},
  {group:'Navigation',label:'02 SKU Catalog',kind:'navigation',view:'catalog',description:'Search and browse industrial warehouse SKUs.',keywords:'inventory products parts'},
  {group:'Navigation',label:'03 Floor & Scan Log',kind:'navigation',view:'floor',description:'Warehouse zones, action journal and audit export.',keywords:'warehouse zones activity history'},
  {group:'Navigation',label:'04 Ops AI Advisor',kind:'navigation',view:'advisor',description:'Generate a grounded operational recommendation.',keywords:'ai guidance shift summary'},
  {group:'Navigation',label:'05 Safety & SOP Manual',kind:'navigation',view:'sop',description:'Industrial handling and escalation procedures.',keywords:'safety hazmat procedures manual'},
  {group:'Navigation',label:'06 Limits & Settings',kind:'navigation',view:'settings',description:'Configure weight, budget and shift context.',keywords:'preferences configuration limits'},
  {group:'Operations Actions',label:'Run Live Shift',kind:'action',action:'run-live-shift',description:'Run the three-part live scan demonstration.',keywords:'demo sequence'},
  {group:'Operations Actions',label:'Quick Scan Demo Load',kind:'action',action:'quick-scan',description:'Load the mixed demo pick and refresh all live views.',keywords:'quick scan demo items'},
  {group:'Operations Actions',label:'Simulate Unscanned Drop',kind:'action',action:'unscanned-drop',description:'Place the scan station on refusal hold.',keywords:'camera alert refusal'},
  {group:'Operations Actions',label:'Toggle Live Optical Cam',kind:'action',action:'toggle-live-cam',description:'Open or close the camera and scan simulator.',keywords:'scanner camera optical'},
  {group:'Operations Actions',label:'Complete & Dispatch Pick',kind:'action',action:'dispatch-pick',description:'Verify current state and open the dispatch manifest.',keywords:'manifest dispatch'},
  {group:'Operations Actions',label:'Start Guided Demo Tour',kind:'action',action:'guided-tour',description:'Start the four-stop guided walkthrough.',keywords:'tour walkthrough'},
  {group:'Operations Actions',label:'Export Audit CSV',kind:'action',action:'export-csv',description:'Download the current snapshot, journal and dispatch history.',keywords:'csv audit download'},
  {group:'Operations Actions',label:'Download Pick Slip',kind:'action',action:'pick-slip',description:'Download a text pick slip for the current trolley.',keywords:'pick slip file'},
  {group:'Operations Actions',label:'Reset Trolley',kind:'action',action:'reset-trolley',description:'Clear the current pick after a second confirmation.',keywords:'clear start over'}
];
// X11_PALETTE_REGISTRY_END
// X11_SHIFT_PRESETS_START
var X11_SHIFT_PRESETS = [
  {label:'Shift A - Warehouse Pick #1',maxWeightKg:100,maxBudget:1000},
  {label:'Shift B - Heavy Mechanical Run',maxWeightKg:150,maxBudget:1800},
  {label:'Shift C - Precision Inspection',maxWeightKg:60,maxBudget:750}
];
// X11_SHIFT_PRESETS_END
// X11_CSV_START
var X11_CSV_HEADER = ['RecordType','Timestamp','ShiftLabel','ManifestID','EventOrAction','ItemCount','TotalWeightKg','TotalCostUSD','Status','Details'];
function x11CsvSafeText(value) {
  var text = String(value == null ? '' : value);
  return (/^[=+\-@\t\r]/.test(text) || /^[\t\r\n ]+[=+\-@]/.test(text)) ? "'" + text : text;
}
function x11CsvEscapeCell(value,index) {
  var text = String(value == null ? '' : value);
  if ([0,1,2,3,4,8,9].indexOf(index) !== -1) text = x11CsvSafeText(text);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g,'""') + '"' : text;
}
function x11BuildCsv(rows) {
  var safeRows = Array.isArray(rows) ? rows : [];
  var lines = [X11_CSV_HEADER].concat(safeRows).map(function(row) {
    var cells = Array.isArray(row) ? row : X11_CSV_HEADER.map(function(key) { return row && row[key] != null ? row[key] : ''; });
    return X11_CSV_HEADER.map(function(_key,index) { return x11CsvEscapeCell(cells[index],index); }).join(',');
  });
  return '\uFEFF' + lines.join('\r\n');
}
// X11_CSV_END
let x11PaletteOpen = false;
let x11PaletteItems = [];
let x11PaletteActive = 0;
let x11PaletteReturnFocus = null;
let x11ShiftMenuOpen = false;
let x11ExportPending = false;
let x11ResetConfirmUntil = 0;
let x11ResetConfirmTimer = null;
let x11ExportRestoreTimer = null;
let x11PendingDispatch = null;

function x11MotionReduced() {
  return Boolean(document.body.classList.contains('reduced-motion') ||
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches));
}
function x11JournalAction(message) {
  var text = String(message || '');
  if (/unscanned/i.test(text)) return 'UNSCANNED_DROP';
  if (/clean camera scan|resolve/i.test(text)) return 'RESOLVE';
  if (/quick scan/i.test(text)) return 'QUICK_SCAN';
  if (/remove/i.test(text)) return 'REMOVE';
  if (/reset|fresh pick/i.test(text)) return 'RESET';
  if (/limit|preset|context/i.test(text)) return 'APPLY_LIMITS';
  if (/dispatch/i.test(text)) return 'DISPATCH';
  if (/add|scan|live shift|rapid shelf/i.test(text)) return 'ADD';
  return 'ACTION';
}
function x11RenderShiftSwitcher() {
  var input = $('shiftLabel'), current = $('x11-shift-current'), trigger = $('x11-shift-trigger');
  if (!input || !current || !trigger) return;
  var label = input.value.trim();
  var preset = X11_SHIFT_PRESETS.find(function(item) {
    return item.label === label && item.maxWeightKg === state.maxWeightKg && item.maxBudget === state.maxBudget;
  });
  current.textContent = preset ? preset.label : 'Custom';
  trigger.setAttribute('aria-label',preset ? 'Shift preset: ' + preset.label : 'Custom shift settings');
}
function x11RenderShiftOptions() {
  var host = $('x11-shift-options');
  if (!host) return;
  var label = ($('shiftLabel') && $('shiftLabel').value.trim()) || '';
  var presetIndex = X11_SHIFT_PRESETS.findIndex(function(item) {
    return item.label === label && item.maxWeightKg === state.maxWeightKg && item.maxBudget === state.maxBudget;
  });
  var html = X11_SHIFT_PRESETS.map(function(item,index) {
    var selected = presetIndex === index;
    return '<button id="x11-shift-option-' + index + '" class="x11-shift-option" type="button" role="option" aria-selected="' + selected +
      '" data-x11-preset-index="' + index + '"><b>' + escapeHtml(item.label) + '</b><small>' + number(item.maxWeightKg,3) +
      ' kg · ' + money(item.maxBudget) + '</small><span>' + (selected ? 'CURRENT' : 'APPLY') + '</span></button>';
  }).join('');
  var customSelected = presetIndex < 0;
  html += '<button id="x11-shift-option-custom" class="x11-shift-option x11-custom-option" type="button" role="option" aria-selected="' +
    customSelected + '" data-x11-preset-index="custom"><b>Custom</b><small>Keep current label and limits</small><span>' +
    (customSelected ? 'CURRENT' : 'SELECT') + '</span></button>';
  host.innerHTML = html;
}
function x11OpenShiftMenu() {
  if (x11PaletteOpen) return;
  var panel = $('x11-shift-popover'), trigger = $('x11-shift-trigger');
  if (!panel || !trigger) return;
  x11RenderShiftOptions();
  panel.hidden = false;
  x11ShiftMenuOpen = true;
  trigger.setAttribute('aria-expanded','true');
  var selected = panel.querySelector('[aria-selected="true"]') || panel.querySelector('[role="option"]');
  selected && selected.focus();
}
function x11CloseShiftMenu(returnFocus) {
  var panel = $('x11-shift-popover'), trigger = $('x11-shift-trigger');
  if (!x11ShiftMenuOpen && (!panel || panel.hidden)) return;
  x11ShiftMenuOpen = false;
  if (panel) panel.hidden = true;
  if (trigger) {
    trigger.setAttribute('aria-expanded','false');
    if (returnFocus) trigger.focus();
  }
}
async function x11ApplyShiftPreset(index) {
  var preset = X11_SHIFT_PRESETS[index], trigger = $('x11-shift-trigger');
  if (!preset || mutationPending || summaryPending) return;
  if (trigger) { trigger.disabled = true; trigger.setAttribute('aria-busy','true'); }
  try {
    var result = await evaluate('updateConfig',{config:{maxWeightKg:preset.maxWeightKg,maxBudget:preset.maxBudget,contextNote:state.contextNote}});
    if (!result) return;
    setValue('shiftLabel',preset.label);
    setValue('settingsShift',preset.label);
    x11RenderShiftSwitcher();
    x11RenderShiftOptions();
    addJournal('Applied shift preset · ' + preset.label);
    showToast(preset.label + ' limits applied.');
    x11CloseShiftMenu(false);
  } catch (error) {
    showError(error.message);
  } finally {
    if (trigger) { trigger.disabled = false; trigger.removeAttribute('aria-busy'); }
  }
}
function x11PaletteSourceItems() {
  var base = X11_PALETTE_REGISTRY.map(function(item) { return Object.assign({},item); });
  var products = catalog.map(function(product) {
    return {group:'SKU Catalog',label:product.sku + ' · ' + product.name,kind:'sku',sku:product.sku,
      description:product.category + ' · ' + product.hazardClass,
      meta:number(product.unitWeightKg,3) + ' kg · ' + money(product.unitCost),
      keywords:[product.sku,product.name,product.category,product.hazardClass,product.unitWeightKg,product.unitCost].join(' ')};
  });
  return base.concat(products);
}
function x11RenderPalette() {
  var host = $('x11-palette-list'), search = $('x11-palette-search'), empty = $('x11-palette-empty');
  if (!host) return;
  var query = (search && search.value || '').trim().toLowerCase();
  var terms = query.split(/\s+/).filter(Boolean);
  var groups = ['Navigation','Operations Actions','SKU Catalog'];
  x11PaletteItems = x11PaletteSourceItems().filter(function(item) {
    var corpus = [item.label,item.description,item.keywords,item.sku,item.category,item.hazardClass].join(' ').toLowerCase();
    return terms.every(function(term) { return corpus.indexOf(term) !== -1; });
  });
  x11PaletteActive = Math.max(0,Math.min(x11PaletteActive,x11PaletteItems.length - 1));
  var output = groups.map(function(group) {
    var matching = x11PaletteItems.map(function(item,index) { return {item:item,index:index}; }).filter(function(row) { return row.item.group === group; });
    if (!matching.length) return '';
    return '<section class="x11-palette-group-wrap"><h3 class="x11-palette-group">' + escapeHtml(group) + '</h3>' +
      matching.map(function(row) {
        var item = row.item, selected = row.index === x11PaletteActive;
        var label = item.action === 'reset-trolley' && Date.now() < x11ResetConfirmUntil ? 'Confirm Reset Trolley' : item.label;
        var desc = item.action === 'reset-trolley' && Date.now() < x11ResetConfirmUntil ? 'Run the trolley reset now; this confirmation expires in four seconds.' : item.description;
        var key = group === 'Navigation' ? item.label.slice(0,2) : group === 'SKU Catalog' ? 'SKU' : '↵';
        return '<button id="x11-palette-option-' + row.index + '" class="x11-palette-option" type="button" role="option" aria-selected="' +
          selected + '" aria-posinset="' + (row.index + 1) + '" aria-setsize="' + x11PaletteItems.length +
          '" data-x11-result-index="' + row.index + '"><span class="x11-palette-key">' + escapeHtml(key) +
          '</span><span class="x11-palette-copy"><b>' + escapeHtml(label) + '</b><small>' + escapeHtml(desc || '') +
          '</small></span><span class="x11-palette-meta">' + escapeHtml(item.meta || item.view || '') + '</span></button>';
      }).join('') + '</section>';
  }).join('');
  host.innerHTML = output;
  if (empty) empty.hidden = x11PaletteItems.length !== 0;
  if (search) {
    var active = $('x11-palette-option-' + x11PaletteActive);
    if (active) search.setAttribute('aria-activedescendant',active.id);
    else search.removeAttribute('aria-activedescendant');
  }
}
function x11SetPaletteActive(index) {
  if (!x11PaletteItems.length) return;
  x11PaletteActive = Math.max(0,Math.min(x11PaletteItems.length - 1,index));
  var list = $('x11-palette-list');
  if (!list) return;
  list.querySelectorAll('[role="option"]').forEach(function(option) {
    var active = Number(option.dataset.x11ResultIndex) === x11PaletteActive;
    option.setAttribute('aria-selected',String(active));
    if (active) {
      $('x11-palette-search') && $('x11-palette-search').setAttribute('aria-activedescendant',option.id);
      option.scrollIntoView({block:'nearest',behavior:x11MotionReduced() ? 'auto' : 'smooth'});
    }
  });
}
function x11OpenPalette() {
  var palette = $('x11-command-palette'), search = $('x11-palette-search');
  if (!palette || x11PaletteOpen) return;
  x11CloseShiftMenu(false);
  x11PaletteReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  x11PaletteOpen = true;
  x11PaletteActive = 0;
  if (!palette.open) palette.showModal();
  x11RenderPalette();
  if (search) { search.value = ''; x11RenderPalette(); search.focus(); }
}
function x11ClosePalette(returnFocus) {
  var palette = $('x11-command-palette');
  if (!palette || !x11PaletteOpen) return;
  x11PaletteOpen = false;
  if (palette.open) palette.close();
  var focusTarget = x11PaletteReturnFocus;
  x11PaletteReturnFocus = null;
  if (returnFocus && focusTarget && focusTarget.isConnected && typeof focusTarget.focus === 'function') focusTarget.focus();
}
function x11TogglePalette() {
  if (x11PaletteOpen) x11ClosePalette(true);
  else x11OpenPalette();
}
function x11ClickControl(id) {
  var button = $(id);
  if (button && !button.disabled) button.click();
}
function x11RunPaletteAction(action) {
  if (mutationPending || summaryPending) return;
  if (action === 'reset-trolley') {
    if (Date.now() >= x11ResetConfirmUntil) {
      x11ResetConfirmUntil = Date.now() + 4000;
      showToast('Select Reset Trolley again within 4 seconds to confirm.');
      x11RenderPalette();
      x12ClearTimeout(x11ResetConfirmTimer);
      x11ResetConfirmTimer = x12SetTimeout(function() {
        x11ResetConfirmUntil = 0;
        if (x11PaletteOpen) x11RenderPalette();
      },4000);
      return;
    }
    x12ClearTimeout(x11ResetConfirmTimer);
    x11ResetConfirmUntil = 0;
  }
  x11ClosePalette(false);
  x12SetTimeout(function() {
    if (action === 'run-live-shift') x11ClickControl('runLiveShiftButton');
    else if (action === 'quick-scan') x11ClickControl('quickScanButton');
    else if (action === 'unscanned-drop') x11ClickControl('unscannedButton');
    else if (action === 'toggle-live-cam') x11ClickControl($('liveCamDrawer') && !$('liveCamDrawer').hidden ? 'closeLiveCamButton' : 'liveCamButton');
    else if (action === 'dispatch-pick') x11ClickControl('dispatchButton');
    else if (action === 'guided-tour') x11ClickControl('x10-guided-demo');
    else if (action === 'export-csv') x11ExportAuditCsv($('x11-export-audit'));
    else if (action === 'pick-slip') x11ClickControl('pickSlipButton');
    else if (action === 'reset-trolley') x11ClickControl('resetButton');
  },0);
}
async function x11AddPaletteSku(sku) {
  if (mutationPending || shiftRunning) return;
  var product = catalog.find(function(item) { return item.sku === sku; });
  if (!product) { showError('That SKU is no longer available in the loaded catalog.'); return; }
  try {
    var result = await evaluate('add',{item:{sku:product.sku,quantity:1}},'Rapid shelf scan · ' + product.sku + ' from command palette');
    if (result) {
      triggerLaserSweep();
      playTone();
      showToast(product.sku + ' scanned onto the trolley.');
    }
  } catch (error) {
    showError(error.message);
  }
}
function x11RunPaletteItem(item) {
  if (!item) return;
  if (item.kind === 'navigation') {
    x11ClosePalette(false);
    x12SetTimeout(function() { showView(item.view); },0);
  } else if (item.kind === 'sku') {
    x11ClosePalette(false);
    x12SetTimeout(function() { void x11AddPaletteSku(item.sku); },0);
  } else {
    x11RunPaletteAction(item.action);
  }
}
function x11BuildAuditRows(now) {
  var stamp = now instanceof Date ? now.toISOString() : new Date().toISOString();
  var shift = ($('shiftLabel') && $('shiftLabel').value.trim()) || 'Active pick';
  var activeAlertCount = alerts.length + (unscannedDrop ? 1 : 0);
  var currentStatus = activeAlertCount ? 'ALERT (' + activeAlertCount + ')' : 'COMPLIANT';
  var itemDetails = state.items.map(function(line) { return line.sku + ' x' + line.quantity; });
  itemDetails.push('Max Weight: ' + number(state.maxWeightKg,3) + ' kg');
  itemDetails.push('Max Budget: ' + money(state.maxBudget));
  var rows = [[
    'CURRENT_SNAPSHOT',stamp,shift,'','SNAPSHOT',
    metrics ? metrics.totalItems : 0,
    metrics ? Number(metrics.totalWeightKg).toFixed(3) : '0.000',
    metrics ? Number(metrics.totalCost).toFixed(2) : '0.00',
    currentStatus,itemDetails.join('; ')
  ]];
  x11JournalLog.slice().sort(function(a,b) { return Date.parse(a.timestampIso) - Date.parse(b.timestampIso); }).forEach(function(entry) {
    rows.push([
      'SCAN_JOURNAL',entry.timestampIso || '',shift,'',entry.action || 'ACTION',
      entry.itemCount == null ? '' : entry.itemCount,
      entry.totalWeightKg == null ? '' : Number(entry.totalWeightKg).toFixed(3),
      entry.totalCostUSD == null ? '' : Number(entry.totalCostUSD).toFixed(2),
      entry.level || '',entry.details || ''
    ]);
  });
  var history = x10StorageRead().slice().reverse();
  history.forEach(function(record) {
    rows.push([
      'DISPATCH_HISTORY',record.createdAt || '',record.shiftLabel || shift,record.manifestId || '',
      'DISPATCH',record.totalItems == null ? '' : record.totalItems,
      record.totalWeightKg == null ? '' : Number(record.totalWeightKg).toFixed(3),
      record.totalCost == null ? '' : Number(record.totalCost).toFixed(2),
      'DISPATCHED',(record.items || []).map(function(item) { return item.sku + ' x' + item.quantity; }).join('; ')
    ]);
  });
  return rows;
}
function x11LocalFileStamp(date) {
  function two(value) { return String(value).padStart(2,'0'); }
  return date.getFullYear() + two(date.getMonth() + 1) + two(date.getDate()) + '-' + two(date.getHours()) + two(date.getMinutes());
}
function x11ExportAuditCsv(button) {
  if (x11ExportPending) return;
  if (!metrics) { showError('Trolley metrics are not ready yet. Try exporting after the API connects.'); return; }
  x11ExportPending = true;
  var exportButton = button || $('x11-export-audit');
  var oldHtml = exportButton ? exportButton.innerHTML : '';
  x11ActiveExportButton = exportButton;
  x11ActiveExportHtml = oldHtml;
  if (exportButton) { exportButton.disabled = true; exportButton.setAttribute('aria-busy','true'); }
  try {
    var rows = x11BuildAuditRows(new Date());
    var csv = x11BuildCsv(rows);
    var blob = new Blob([csv],{type:'text/csv;charset=utf-8'});
    var url = x12CreateObjectURL(blob);
    var anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'smart-trolley-audit-' + x11LocalFileStamp(new Date()) + '.csv';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    x12SetTimeout(function() { x12RevokeObjectURL(url); },1000);
    if (exportButton) exportButton.textContent = 'Exported ✓';
    addJournal('Audit CSV exported (' + rows.length + ' rows)');
    showToast('Audit CSV downloaded.');
    x12ClearTimeout(x11ExportRestoreTimer);
    x11ExportRestoreTimer = x12SetTimeout(function() {
      if (exportButton) {
        exportButton.innerHTML = oldHtml;
        exportButton.disabled = false;
        exportButton.removeAttribute('aria-busy');
      }
      x11ActiveExportButton = null;
      x11ActiveExportHtml = '';
      x11ExportPending = false;
    },1400);
  } catch (error) {
    if (exportButton) { exportButton.innerHTML = oldHtml; exportButton.disabled = false; exportButton.removeAttribute('aria-busy'); }
    x11ActiveExportButton = null;
    x11ActiveExportHtml = '';
    x11ExportPending = false;
    showError('Could not create the audit CSV: ' + error.message);
  }
}
function x11BindFeatures() {
  x11RenderShiftSwitcher();
  on('x11-command-trigger','click',x11TogglePalette);
  on('x11-palette-close','click',function() { x11ClosePalette(true); });
  on('x11-palette-search','input',function() { x11PaletteActive = 0; x11RenderPalette(); });
  on('x11-palette-search','keydown',function(event) {
    if (event.key === 'ArrowDown') { event.preventDefault(); x11SetPaletteActive(x11PaletteActive + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); x11SetPaletteActive(x11PaletteActive - 1); }
    else if (event.key === 'Home') { event.preventDefault(); x11SetPaletteActive(0); }
    else if (event.key === 'End') { event.preventDefault(); x11SetPaletteActive(x11PaletteItems.length - 1); }
    else if (event.key === 'Enter') { event.preventDefault(); x11RunPaletteItem(x11PaletteItems[x11PaletteActive]); }
  });
  delegate('x11-palette-list','click','[data-x11-result-index]',function(_event,button) {
    x11RunPaletteItem(x11PaletteItems[Number(button.dataset.x11ResultIndex)]);
  });
  delegate('x11-palette-list','pointerover','[data-x11-result-index]',function(_event,button) {
    x11SetPaletteActive(Number(button.dataset.x11ResultIndex));
  });
  on('x11-command-palette','click',function(event) {
    if (event.target === event.currentTarget) x11ClosePalette(true);
  });
  on('x11-command-palette','cancel',function(event) {
    event.preventDefault();
    x11ClosePalette(true);
  });
  on('x11-command-palette','keydown',function(event) { if (event.key === 'Tab' && x11PaletteOpen) x12TrapFocus(event, $('x11-command-palette')); });
  on('x11-shift-trigger','click',function() {
    if (x11ShiftMenuOpen) x11CloseShiftMenu(false);
    else x11OpenShiftMenu();
  });
  delegate('x11-shift-options','click','.x11-shift-option',function(_event,button) {
    if (button.dataset.x11PresetIndex === 'custom') { x11CloseShiftMenu(true); return; }
    void x11ApplyShiftPreset(Number(button.dataset.x11PresetIndex));
  });
  on('x11-shift-trigger','keydown',function(event) {
    if (['ArrowDown','Enter',' '].includes(event.key)) { event.preventDefault(); x11OpenShiftMenu(); }
  });
  on('x11-shift-options','keydown',function(event) {
    var host = $('x11-shift-options');
    if (!host) return;
    var options = Array.from(host.querySelectorAll('[role="option"]'));
    var index = options.indexOf(event.target.closest('[role="option"]'));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = options.length - 1;
      else index = (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      options[index] && options[index].focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      x11CloseShiftMenu(true);
    }
  });
  on('x11-export-audit','click',function(event) { x11ExportAuditCsv(event.currentTarget); });
  delegate('view-floor','click','[data-x11-export]',function(event) { x11ExportAuditCsv(event.currentTarget); });
  on('shiftLabel','input',x11RenderShiftSwitcher);
  on('settingsShift','input',x11RenderShiftSwitcher);
  x12AddGlobalListener(document, 'pointerdown',function(event) {
    var wrapper = document.querySelector('.x11-shift-switcher');
    if (x11ShiftMenuOpen && wrapper && event.target instanceof Node && !wrapper.contains(event.target)) x11CloseShiftMenu(false);
  });
  x12AddGlobalListener(document, 'keydown',function(event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      event.stopImmediatePropagation();
      x11TogglePalette();
      return;
    }
    if (event.key === 'Escape' && x12CloseTopLayer()) { event.preventDefault(); event.stopImmediatePropagation(); }
  },true);
}

// X10_CODE39_START
var X10_CODE39_PATTERNS = {
    '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn','4':'nnnwwnnnw',
    '5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw','8':'wnnwnnwnn','9':'nnwwnnwnn',
    'A':'wnnnnwnnw','B':'nnwnnwnnw','C':'wnwnnwnnn','D':'nnnnwwnnw','E':'wnnnwwnnn',
    'F':'nnwnwwnnn','G':'nnnnnwwnw','H':'wnnnnwwnn','I':'nnwnnwwnn','J':'nnnnwwwnn',
    'K':'wnnnnnnww','L':'nnwnnnnww','M':'wnwnnnnwn','N':'nnnnwnnww','O':'wnnnwnnwn',
    'P':'nnwnwnnwn','Q':'nnnnnnwww','R':'wnnnnnwwn','S':'nnwnnnwwn','T':'nnnnwnwwn',
    'U':'wwnnnnnnw','V':'nwwnnnnnw','W':'wwwnnnnnn','X':'nwnnwnnnw','Y':'wwnwnnnnn',
    'Z':'nwwnwnnnn','-':'nwnnnnwnw','.':'wwnnnwnnn',' ':'nwwnnnwnn','*':'nwnnwnwnn',
    '$':'nwnwnwnnn','/':'nwnwnnnwn','+':'nwnnnwnwn','%':'nnnwnwnwn'
};
function x10Code39Svg(input) {
  const patterns = X10_CODE39_PATTERNS;
  const raw = String(input == null ? '' : input).toUpperCase();
  let normalized = '';
  for (const character of raw) {
    if (Object.prototype.hasOwnProperty.call(patterns, character) && character !== '*') normalized += character;
  }
  if (!normalized) normalized = 'EMPTY';
  const encoded = '*' + normalized + '*';
  const narrow = 2, wide = 6, barHeight = 64, quiet = 20, gap = 2;
  const viewWidth = quiet * 2 + encoded.length * 30 + Math.max(0, encoded.length - 1) * gap;
  let x = quiet, bars = '';
  for (let c = 0; c < encoded.length; c += 1) {
    const pattern = patterns[encoded[c]];
    for (let i = 0; i < pattern.length; i += 1) {
      const width = pattern[i] === 'w' ? wide : narrow;
      if (i % 2 === 0) bars += '<rect x="' + x + '" y="0" width="' + width + '" height="' + barHeight + '"></rect>';
      x += width;
    }
    if (c < encoded.length - 1) x += gap;
  }
  const label = escapeHtml(normalized);
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + viewWidth + '" height="88" viewBox="0 0 ' + viewWidth + ' 88" role="img" aria-label="Code 39 barcode ' + label + '" preserveAspectRatio="xMidYMid meet"><g fill="currentColor">' + bars + '</g><text x="' + (viewWidth / 2) + '" y="81" fill="currentColor" text-anchor="middle" font-family="monospace" font-size="11" letter-spacing="1">' + label + '</text></svg>';
}
// X10_CODE39_END
const X10_HISTORY_KEY = 'smartTrolley.dispatchHistory.v1';
const X10_HISTORY_MAX = 50;
const X10_CATEGORIES = ['Mechanical','Electrical','Chemical/Hazmat','Packaging','Safety'];
const X10_COLORS = {'Mechanical':'#38BDF8','Electrical':'#F59E0B','Chemical/Hazmat':'#EF4444','Packaging':'#A78BFA','Safety':'#10B981'};
let x10History = [];
let x10StorageUnavailable = false;
let x10ClearTimer = null;
let x10ViewerRecord = null;
let x10ViewerReturnFocus = null;
let x10Metric = 'weight';
let x10HighlightedCategory = '';
let x10SparkPoints = [];
let x10NextAction = 'initial';
let x10EvaluationSequence = 0;
let x10LastSparkSequence = -1;
let x10TourIndex = 0;
let x10TourScrollHandler = null;
let x10TourResizeHandler = null;
let x10TourRaf = 0;
const x10TourSteps = [
  {view:'command',selector:'#opticalBar',title:'Optical Camera Bar & Live Ops',copy:'The scan bar summarizes the current API-backed trolley status. Actions are evaluated by the operations service, and the live indicator reports the connection.'},
  {view:'command',selector:'#rapidShelfGrid',title:'Fast scans & load model',copy:'Choose a shelf shortcut to add one catalog item. The deck groups catalog weights by handling bay and estimates left-to-right load balance.'},
  {view:'command',selector:'#activeAlerts, #unscannedButton',title:'Alerts & scan refusal',copy:'Review active rule alerts before moving the pick. A simulated unscanned drop places the trolley on hold until a clean scan resolves it.'},
  {view:'advisor',selector:'.advisor-grid',title:'Shift guidance',copy:'Choose an operational focus to add context, then review the API recommendation beside the live trolley state.'}
];
function x10SafeNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function x10Escape(value) { return escapeHtml(String(value == null ? '' : value)); }
function x10Percent(value) { return number(Math.round(x10SafeNumber(value) * 10) / 10, 1) + '%'; }
function x10StoredText(value, fallback, maxLength = X12_MAX_STORED_TEXT) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback;
  return String(value).replace(/[\u0000-\u001F\u007F-\u009F]/g, '').slice(0, maxLength) || fallback;
}
function x10StoredNumber(value, fallback, max = 100_000_000) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(max, parsed)) : fallback;
}
function x10NormalizeRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record) || typeof record.manifestId !== 'string') return null;
  const manifestId = x10StoredText(record.manifestId, '', 80);
  if (!manifestId) return null;
  const rawItems = Array.isArray(record.items) ? record.items.slice(0, X12_MAX_HISTORY_ITEMS) : [];
  const items = rawItems.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const sku = x10StoredText(item.sku, '', 64), quantity = x10StoredNumber(item.quantity, 0, 1_000_000);
    if (!sku || quantity <= 0) return null;
    const unitWeightKg = x10StoredNumber(item.unitWeightKg, 0, 100_000), unitCost = x10StoredNumber(item.unitCost, 0, 10_000_000);
    return {sku, name:x10StoredText(item.name, sku), category:x10StoredText(item.category, 'Uncategorized', 80),
      hazardClass:x10StoredText(item.hazardClass, 'Not specified', 80), quantity, unitWeightKg, unitCost,
      lineWeightKg:x10StoredNumber(item.lineWeightKg, unitWeightKg * quantity, 100_000_000),
      lineCost:x10StoredNumber(item.lineCost, unitCost * quantity, 100_000_000)};
  }).filter(Boolean);
  return {manifestId, shiftLabel:x10StoredText(record.shiftLabel, 'Active pick', 80), createdAt:x10StoredText(record.createdAt, new Date(0).toISOString(), 40),
    totalItems:x10StoredNumber(record.totalItems, items.reduce((sum,item) => sum + item.quantity, 0), 100_000_000),
    totalWeightKg:x10StoredNumber(record.totalWeightKg, items.reduce((sum,item) => sum + item.lineWeightKg, 0), 100_000_000),
    totalCost:x10StoredNumber(record.totalCost, items.reduce((sum,item) => sum + item.lineCost, 0), 100_000_000),
    status:x10StoredText(record.status, 'DISPATCHED', 40), items};
}
function x10StorageRead() {
  try {
    const raw = window.localStorage.getItem(X10_HISTORY_KEY);
    if (raw && raw.length > X12_MAX_STORAGE_BYTES) throw new Error('Stored dispatch history exceeds the safe size limit.');
    const parsed = raw ? JSON.parse(raw) : [];
    x10StorageUnavailable = false;
    return Array.isArray(parsed) ? parsed.slice(0, X10_HISTORY_MAX).map(x10NormalizeRecord).filter(Boolean) : [];
  } catch (_) { x10StorageUnavailable = true; return []; }
}
function x10StorageWrite() {
  try {
    window.localStorage.setItem(X10_HISTORY_KEY,JSON.stringify(x10History.slice(0,X10_HISTORY_MAX)));
    x10StorageUnavailable = false;
  } catch (_) { x10StorageUnavailable = true; }
  setHidden('x10-history-storage',!x10StorageUnavailable);
}
function x10LoadHistory() {
  x10History = x10StorageRead();
  setHidden('x10-history-storage',!x10StorageUnavailable);
  x10RenderHistory();
}
function x10RenderHistory() {
  const list = $('x10-history-list');
  setText('x10-history-count',x10History.length);
  setHidden('x10-history-storage',!x10StorageUnavailable);
  if (!list) return;
  if (!x10History.length) { list.innerHTML = '<p class="x10-empty">No dispatches recorded yet.</p>'; return; }
  list.innerHTML = x10History.map(record => {
    const date = new Date(record.createdAt), time = Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString();
    return '<button class="x10-history-row" type="button" data-x10-manifest-id="' + x10Escape(record.manifestId) + '" aria-label="Open manifest ' + x10Escape(record.manifestId) + '">' +
      '<span class="x10-history-id">' + x10Escape(record.manifestId) + '</span><span class="x10-history-shift">' + x10Escape(record.shiftLabel) + '</span>' +
      '<span class="x10-history-time">' + x10Escape(time) + '</span><span class="x10-history-numeric">' + number(record.totalItems,2) + ' units</span>' +
      '<span class="x10-history-numeric">' + number(record.totalWeightKg,3) + ' kg</span><span class="x10-history-numeric">' + money(record.totalCost) + '</span></button>';
  }).join('');
}
function x10ManifestId() {
  const year = new Date().getFullYear();
  let highest = 0;
  for (const record of x10History) {
    const match = record.manifestId.match(/^ST-(\d{4})-(\d+)$/);
    if (match && Number(match[1]) === year) highest = Math.max(highest,Number(match[2]));
  }
  return 'ST-' + year + '-' + String(highest + 1).padStart(3,'0');
}
function x10Snapshot() {
  const label = ($('shiftLabel') && $('shiftLabel').value.trim()) || 'Active pick';
  const items = state.items.map(line => {
    const product = catalog.find(entry => entry.sku === line.sku);
    if (!product) return null;
    const quantity = x10SafeNumber(line.quantity,0);
    const unitWeightKg = x10SafeNumber(product.unitWeightKg,0), unitCost = x10SafeNumber(product.unitCost,0);
    return {sku:product.sku,name:product.name,category:product.category,hazardClass:product.hazardClass,quantity:quantity,
      unitWeightKg:unitWeightKg,unitCost:unitCost,lineWeightKg:unitWeightKg*quantity,lineCost:unitCost*quantity};
  }).filter(Boolean);
  return {manifestId:x10ManifestId(),shiftLabel:label,createdAt:new Date().toISOString(),
    totalItems:x10SafeNumber(metrics && metrics.totalItems,0),totalWeightKg:x10SafeNumber(metrics && metrics.totalWeightKg,0),
    totalCost:x10SafeNumber(metrics && metrics.totalCost,0),status:String(metrics && metrics.status || 'WITHIN_LIMIT'),items:items};
}
function x10RecordDispatch(snapshot) {
  const latest = x10StorageRead();
  if (latest.length) x10History = latest;
  const record = x10NormalizeRecord(snapshot || x10Snapshot());
  if (!record) return null;
  if (x10History.some(item => item.manifestId === record.manifestId)) record.manifestId = x10ManifestId();
  x10History = [record].concat(x10History.filter(item => item.manifestId !== record.manifestId)).slice(0,X10_HISTORY_MAX);
  x10StorageWrite();
  x10RenderHistory();
  addJournal('Dispatch recorded · ' + record.manifestId);
  return record;
}
function x10TableRows(record) {
  if (!record.items.length) return '<tr><td colspan="9">No item lines were recorded.</td></tr>';
  return record.items.map(item => '<tr><td>' + x10Escape(item.sku) + '</td><td>' + x10Escape(item.name) + '</td><td>' +
    x10Escape(item.category) + '</td><td>' + x10Escape(item.hazardClass) + '</td><td>' + number(item.quantity,3) + '</td><td>' +
    number(item.unitWeightKg,3) + ' kg</td><td>' + number(item.lineWeightKg,3) + ' kg</td><td>' + money(item.unitCost) +
    '</td><td>' + money(item.lineCost) + '</td></tr>').join('');
}
function x10Barcode(id,hostId) { setHtml(hostId,x10Code39Svg(id)); }
function x10RenderDispatchExtras(record,statusLabel) {
  if (!record) return;
  setText('x10-dispatch-id',record.manifestId);
  x10Barcode(record.manifestId,'x10-dispatch-barcode');
  setText('x10-dispatch-print-note',statusLabel === 'PRE-DISPATCH' ? 'PRE-DISPATCH · Snapshot captured when the dispatch preview opened.' : 'DISPATCHED · ' + record.createdAt.replace('T',' ').replace(/\.\d{3}Z$/,' UTC'));
  setHidden('x10-dispatch-extras',false);
}
function x10RenderManifest(record) {
  if (!record) return;
  setText('x10-view-id',record.manifestId);
  setText('x10-view-title','Manifest ' + record.manifestId);
  setText('x10-view-shift',record.shiftLabel);
  const date = new Date(record.createdAt);
  setText('x10-view-time',Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString());
  x10Barcode(record.manifestId,'x10-view-barcode');
  setHtml('x10-view-items',x10TableRows(record));
  setText('x10-view-total-items',number(record.totalItems,2) + ' units');
  setText('x10-view-total-weight',number(record.totalWeightKg,3) + ' kg');
  setText('x10-view-total-cost',money(record.totalCost));
}
function x10OpenManifest(record) {
  x10ViewerReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  x10ViewerRecord = record;
  x10RenderManifest(record);
  setHidden('x10-manifest-view',false);
  $('x10-manifest-view')?.focus();
}
function x10CloseManifest() {
  const viewer = $('x10-manifest-view');
  if (!viewer || viewer.hidden) return;
  setHidden('x10-manifest-view',true);
  x10ViewerRecord = null;
  if (x10ViewerReturnFocus && x10ViewerReturnFocus.isConnected) x10ViewerReturnFocus.focus();
  x10ViewerReturnFocus = null;
}
function x10PrintManifest(record,statusLabel) {
  if (!record) return;
  const date = new Date(record.createdAt), time = Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
  const html = '<article class="x10-print-sheet"><h1>Smart-Trolley · Industries Dispatch Manifest</h1>' +
    '<div class="x10-print-meta"><div>MANIFEST ID<b>' + x10Escape(record.manifestId) + '</b></div><div>STATUS<b>' + x10Escape(statusLabel || record.status) + '</b></div>' +
    '<div>SHIFT / TROLLEY LABEL<b>' + x10Escape(record.shiftLabel) + '</b></div><div>DISPATCH TIME<b>' + x10Escape(time) + '</b></div></div>' +
    '<div class="x10-print-compliance">Live evaluation status: ' + x10Escape(record.status) + ' · Manifest details are from the verified trolley state.</div>' +
    '<div class="x10-print-manifest-id">' + x10Escape(record.manifestId) + '</div><div class="x10-print-barcode">' + x10Code39Svg(record.manifestId) + '</div>' +
    '<table><thead><tr><th>SKU</th><th>ITEM</th><th>CATEGORY</th><th>HAZARD</th><th>QTY</th><th>UNIT WT</th><th>LINE WT</th><th>UNIT COST</th><th>LINE COST</th></tr></thead><tbody>' +
    x10TableRows(record) + '</tbody></table><div class="x10-print-totals"><span>ITEMS ' + number(record.totalItems,2) +
    ' units</span><span>WEIGHT ' + number(record.totalWeightKg,3) + ' kg</span><span>COST ' + money(record.totalCost) + '</span></div>' +
    '<div class="x10-print-signoff"><b>COMPLIANCE & HANDOVER</b><p>Confirm load security, approved segregation, route and receiving location before movement.</p>' +
    '<div class="x10-signature-row"><div class="x10-signature-cell"><span>PICKER</span></div><div class="x10-signature-cell"><span>SAFETY SUPERVISOR</span></div><div class="x10-signature-cell"><span>DISPATCH LEAD</span></div></div></div></article>';
  setHtml('x10-print-root',html);
  setHidden('x10-print-root',false);
  x12RequestAnimationFrame(() => window.print());
}
function x10BayCategory(category) {
  if (category === 'Mechanical' || category === 'Packaging') return 'a';
  if (category === 'Electrical' || category === 'Safety') return 'b';
  if (category === 'Chemical/Hazmat') return 'c';
  return '';
}
function x10RenderBay(code,data,capacity) {
  setText('x10-bay-' + code + '-units',number(data.units,2) + ' units');
  setText('x10-bay-' + code + '-kg',number(data.kg,3) + ' kg');
  setText('x10-bay-' + code + '-pct',x10Percent(capacity > 0 ? data.kg / capacity * 100 : (data.kg > 0 ? 100 : 0)));
  setText('x10-bay-' + code + '-svg-units',number(data.units,2));
  setText('x10-bay-' + code + '-svg-kg',number(data.kg,3) + ' kg');
  const fill = $('x10-bay-' + code + '-fill');
  if (fill) {
    const pct = capacity > 0 ? Math.min(100,Math.max(0,data.kg / capacity * 100)) : (data.kg > 0 ? 100 : 0);
    fill.setAttribute('width',String(Math.round(pct * 1.05 * 10) / 10));
    fill.classList.toggle('x10-fill-amber',pct > 85 && pct < 100);
    fill.classList.toggle('x10-fill-danger',pct >= 100);
  }
}
function x10RenderDeck() {
  const bays = {a:{units:0,kg:0},b:{units:0,kg:0},c:{units:0,kg:0}};
  for (const line of state.items) {
    const product = catalog.find(entry => entry.sku === line.sku);
    const bay = product ? x10BayCategory(product.category) : '';
    if (!bay) continue;
    bays[bay].units += x10SafeNumber(line.quantity,0);
    bays[bay].kg += x10SafeNumber(product.unitWeightKg,0) * x10SafeNumber(line.quantity,0);
  }
  const capacity = x10SafeNumber(state.maxWeightKg,0) / 3;
  for (const code of ['a','b','c']) x10RenderBay(code,bays[code],capacity);
  const total = bays.a.kg + bays.b.kg + bays.c.kg;
  const left = bays.a.kg + bays.c.kg / 2, right = bays.b.kg + bays.c.kg / 2;
  const leftPct = total > 0 ? left / total * 100 : 50, rightPct = total > 0 ? right / total * 100 : 50;
  setText('x10-balance-values',total > 0 ? 'L ' + x10Percent(leftPct) + ' · R ' + x10Percent(rightPct) : 'L —% · R —%');
  $('x12-load-balance-meter')?.setAttribute('aria-valuenow', String(Math.round(Math.max(0, Math.min(100, rightPct)))));
  $('x12-load-balance-meter')?.setAttribute('aria-valuetext', total > 0 ? 'Right side ' + x10Percent(rightPct) + ', left side ' + x10Percent(leftPct) : 'No trolley load');
  const balance = $('x10-balance-status'), marker = $('x10-balance-marker');
  const imbalance = total > 10 && Math.max(leftPct,rightPct) > 65;
  if (balance) {
    balance.classList.toggle('x10-no-load',total <= 0);
    balance.classList.toggle('x10-heavy',imbalance);
    balance.textContent = total <= 0 ? 'NO LOAD' : imbalance ? (leftPct > rightPct ? 'LEFT HEAVY' : 'RIGHT HEAVY') : 'BALANCED';
  }
  if (marker) {
    marker.style.left = total > 0 ? Math.max(8,Math.min(92,rightPct)) + '%' : '50%';
    marker.classList.toggle('x10-marker-amber',imbalance);
  }
  setHidden('x10-balance-badge',!imbalance);
  const hasHazmat = state.items.some(line => catalog.find(entry => entry.sku === line.sku)?.category === 'Chemical/Hazmat');
  const hasElectrical = state.items.some(line => catalog.find(entry => entry.sku === line.sku)?.category === 'Electrical');
  const hasPackaging = state.items.some(line => catalog.find(entry => entry.sku === line.sku)?.category === 'Packaging');
  const compatibility = alerts.some(alert => {
    const message = String(alert.message || '');
    return alert.code === 'INCOMPATIBLE_ITEMS' || (/chemical[\/\s-]*hazmat/i.test(message) && /electrical|packaging/i.test(message));
  });
  const breach = compatibility && hasHazmat && (hasElectrical || hasPackaging);
  $('x10-divider-ac')?.classList.toggle('x10-breach',breach && hasPackaging);
  $('x10-divider-cb')?.classList.toggle('x10-breach',breach && hasElectrical);
  const badge = $('x10-seg-badge');
  if (badge) {
    badge.classList.toggle('x10-status-danger',breach);
    badge.classList.toggle('x10-status-ok',!breach);
    badge.textContent = breach ? 'SEGREGATION BREACH' : 'SEGREGATION OK';
  }
  setHidden('x10-seg-badge',state.items.length === 0);
  setHidden('x10-deck',false);
}
function x10CategoryTotals() {
  const totals = {};
  for (const category of X10_CATEGORIES) totals[category] = {weight:0,cost:0};
  for (const line of state.items) {
    const product = catalog.find(entry => entry.sku === line.sku);
    if (!product || !totals[product.category]) continue;
    const qty = x10SafeNumber(line.quantity,0);
    totals[product.category].weight += x10SafeNumber(product.unitWeightKg,0) * qty;
    totals[product.category].cost += x10SafeNumber(product.unitCost,0) * qty;
  }
  return totals;
}
function x10SetHighlight(category) {
  document.querySelectorAll('#x10-donut-segments circle, #x10-donut-legend .x10-legend-row').forEach(element => {
    element.classList.toggle('x10-highlight',!!category && element.dataset.x10Category === category);
  });
}
function x10RenderDonut() {
  const totals = x10CategoryTotals(), field = x10Metric === 'weight' ? 'weight' : 'cost';
  const overall = x10SafeNumber(field === 'weight' ? metrics.totalWeightKg : metrics.totalCost,0);
  setText('x10-donut-title',field === 'weight' ? 'Category Weight & Spend' : 'Category Spend & Weight');
  setText('x10-donut-total',field === 'weight' ? number(overall,3) : money(overall));
  setText('x10-donut-unit',field === 'weight' ? 'kg' : 'USD');
  setHidden('x10-donut-total',overall <= 0);
  setHidden('x10-donut-unit',overall <= 0);
  setHidden('x10-donut-empty',overall > 0);
  const segmentHost = $('x10-donut-segments'), legend = $('x10-donut-legend');
  if (!segmentHost || !legend) return;
  let consumed = 0, svg = '';
  for (const category of X10_CATEGORIES) {
    const share = overall > 0 ? totals[category][field] / overall * 100 : 0;
    if (share > 0) {
      const segment = Math.max(0,Math.min(100 - consumed,share));
      svg += '<circle cx="21" cy="21" r="15.9155" pathLength="100" stroke="' + X10_COLORS[category] +
        '" stroke-dasharray="' + segment + ' ' + (100 - segment) + '" stroke-dashoffset="' + (-consumed) +
        '" data-x10-category="' + x10Escape(category) + '" class="' + (x10HighlightedCategory === category ? 'x10-highlight' : '') + '"></circle>';
      consumed += segment;
    }
  }
  segmentHost.innerHTML = svg;
  legend.innerHTML = X10_CATEGORIES.map(category => {
    const value = totals[category][field], share = overall > 0 ? value / overall * 100 : 0;
    const formatted = field === 'weight' ? number(value,3) + ' kg' : money(value);
    return '<button type="button" class="x10-legend-row ' + (x10HighlightedCategory === category ? 'x10-highlight' : '') +
      '" data-x10-category="' + x10Escape(category) + '" aria-label="' + x10Escape(category + ', ' + formatted + ', ' + x10Percent(share)) +
      '"><i class="x10-legend-swatch"></i><span class="x10-legend-name">' + x10Escape(category) +
      '</span><span class="x10-legend-value">' + formatted + '</span><span class="x10-legend-share">' + x10Percent(share) + '</span></button>';
  }).join('');
  document.querySelectorAll('[data-x10-metric]').forEach(button => {
    const active = button.dataset.x10Metric === x10Metric;
    button.classList.toggle('x10-active',active);
    button.setAttribute('aria-pressed',String(active));
  });
}
function x10AddSparkPoint(action,sequence) {
  if (sequence === x10LastSparkSequence) return;
  x10LastSparkSequence = sequence;
  if (action === 'reset') {
    x10SparkPoints = [{weight:0,budget:0,action:'Pick reset',event:false,sequence:sequence}];
    return;
  }
  if (!['add','remove','quickScan','updateConfig'].includes(action)) return;
  x10SparkPoints.push({weight:x10SafeNumber(metrics.weightUtilizationPct,0),budget:x10SafeNumber(metrics.budgetUtilizationPct,0),
    action:action,event:true,sequence:sequence});
  if (x10SparkPoints.length > 61) x10SparkPoints = x10SparkPoints.slice(-61);
}
function x10RenderSpark() {
  const points = x10SparkPoints, width = 282, left = 28, top = 28, bottom = 112, maxValue = 110;
  const pathFor = key => points.map((point,index) => {
    const x = points.length < 2 ? left + width / 2 : left + index / (points.length - 1) * width;
    const y = bottom - Math.max(0,Math.min(maxValue,point[key])) / maxValue * (bottom - top);
    return (index === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1);
  }).join(' ');
  setText('x10-spark-count',points.filter(point => point.event).length);
  setText('x10-spark-weight-current',x10Percent(metrics.weightUtilizationPct));
  setText('x10-spark-budget-current',x10Percent(metrics.budgetUtilizationPct));
  const weightLine = $('x10-spark-weight-line'), budgetLine = $('x10-spark-budget-line'), pointGroup = $('x10-spark-points');
  if (weightLine) weightLine.setAttribute('d',pathFor('weight'));
  if (budgetLine) budgetLine.setAttribute('d',pathFor('budget'));
  if (pointGroup) pointGroup.innerHTML = points.map((point,index) => {
    const x = points.length < 2 ? left + width / 2 : left + index / (points.length - 1) * width;
    const yWeight = bottom - Math.max(0,Math.min(maxValue,point.weight)) / maxValue * (bottom - top);
    const yBudget = bottom - Math.max(0,Math.min(maxValue,point.budget)) / maxValue * (bottom - top);
    const title = x10Escape(point.action + ' · weight ' + x10Percent(point.weight) + ' · budget ' + x10Percent(point.budget));
    return '<circle class="x10-spark-weight" cx="' + x.toFixed(1) + '" cy="' + yWeight.toFixed(1) + '" r="2.2"><title>' + title + '</title></circle>' +
      '<circle class="x10-spark-budget" cx="' + x.toFixed(1) + '" cy="' + yBudget.toFixed(1) + '" r="2.2"><title>' + title + '</title></circle>';
  }).join('');
}
function x10Refresh(payload) {
  if (!metrics || !payload) return;
  x10NextAction = payload.action || x10NextAction;
  x10AddSparkPoint(payload.action || '',payload.sequence);
  x10RenderDeck();
  x10RenderDonut();
  x10RenderSpark();
  setHidden('x10-analytics',false);
  setHidden('x10-history',false);
  x10RenderHistory();
}
function x10ClearHistory(button) {
  if (button.dataset.x10ClearState === 'confirm') {
    x12ClearTimeout(x10ClearTimer);
    x10History = [];
    x10StorageWrite();
    x10RenderHistory();
    button.dataset.x10ClearState = '';
    button.textContent = 'Clear History';
    showToast('Dispatch history cleared.');
    return;
  }
  button.dataset.x10ClearState = 'confirm';
  button.textContent = 'Confirm clear?';
  x12ClearTimeout(x10ClearTimer);
  x10ClearTimer = x12SetTimeout(() => { button.dataset.x10ClearState = ''; button.textContent = 'Clear History'; },3200);
}
function x10PositionTour() {
  const ring = $('x10-tour-ring'), step = x10TourSteps[x10TourIndex];
  if (!ring || !step || $('x10-tour')?.hidden) return;
  const rects = step.selector.split(',').map(selector => document.querySelector(selector.trim())).filter(element => element && element.getClientRects().length);
  if (!rects.length) { ring.hidden = true; return; }
  const left = Math.min(...rects.map(element => element.getBoundingClientRect().left)) - 6;
  const top = Math.min(...rects.map(element => element.getBoundingClientRect().top)) - 6;
  const right = Math.max(...rects.map(element => element.getBoundingClientRect().right)) + 6;
  const bottom = Math.max(...rects.map(element => element.getBoundingClientRect().bottom)) + 6;
  ring.style.left = Math.max(4,left) + 'px';
  ring.style.top = Math.max(4,top) + 'px';
  ring.style.width = Math.max(0,Math.min(window.innerWidth - Math.max(4,left),right - left)) + 'px';
  ring.style.height = Math.max(0,Math.min(window.innerHeight - Math.max(4,top),bottom - top)) + 'px';
  ring.hidden = false;
}
function x10ScheduleTourPosition() {
  if (x10TourRaf) x12CancelAnimationFrame(x10TourRaf);
  x10TourRaf = x12RequestAnimationFrame(() => { x10TourRaf = 0; x10PositionTour(); });
}
function x10RemoveTourListeners() {
  if (x10TourScrollHandler) window.removeEventListener('scroll',x10TourScrollHandler,true);
  if (x10TourResizeHandler) window.removeEventListener('resize',x10TourResizeHandler);
  x10TourScrollHandler = null;
  x10TourResizeHandler = null;
  if (x10TourRaf) x12CancelAnimationFrame(x10TourRaf);
  x10TourRaf = 0;
}
function x10CloseTour() {
  const wasOpen = $('x10-tour') && !$('x10-tour').hidden;
  setHidden('x10-tour',true);
  setHidden('x10-tour-ring',true);
  x10RemoveTourListeners();
  if (wasOpen) {
    if (activeView !== 'command') showView('command');
    $('x10-guided-demo')?.focus();
  }
}
function x10SetTourStep(index) {
  x10TourIndex = Math.max(0,Math.min(x10TourSteps.length - 1,index));
  const step = x10TourSteps[x10TourIndex];
  if (activeView !== step.view) showView(step.view);
  setText('x10-tour-title',step.title);
  setText('x10-tour-copy',step.copy);
  setText('x10-tour-count',(x10TourIndex + 1) + ' / ' + x10TourSteps.length);
  const back = $('x10-tour-back'), next = $('x10-tour-next');
  if (back) back.disabled = x10TourIndex === 0;
  if (next) next.textContent = x10TourIndex === x10TourSteps.length - 1 ? 'Finish' : 'Next';
  const target = document.querySelector(step.selector.split(',')[0].trim());
  target?.scrollIntoView({behavior:x11MotionReduced() ? 'auto' : 'smooth',block:'center',inline:'nearest'});
  x10ScheduleTourPosition();
}
function x10StartTour() {
  if (!$('x10-tour')) return;
  if (!$('x10-tour').hidden) { x10CloseTour(); return; }
  if (!$('x10-manifest-view')?.hidden) x10CloseManifest();
  showView('command');
  x10TourIndex = 0;
  setHidden('x10-tour',false);
  setHidden('x10-tour-ring',false);
  x10TourScrollHandler = () => x10ScheduleTourPosition();
  x10TourResizeHandler = () => x10ScheduleTourPosition();
  window.addEventListener('scroll',x10TourScrollHandler,{capture:true,passive:true});
  window.addEventListener('resize',x10TourResizeHandler,{passive:true});
  x12RequestAnimationFrame(() => x12RequestAnimationFrame(() => { x10SetTourStep(0); $('x10-tour-next')?.focus(); }));
}
function x10HandleTourAction(action) {
  if (action === 'back') x10SetTourStep(x10TourIndex - 1);
  else if (action === 'next') {
    if (x10TourIndex === x10TourSteps.length - 1) x10CloseTour();
    else x10SetTourStep(x10TourIndex + 1);
  } else if (action === 'skip') x10CloseTour();
}
function x10PrintCurrentDispatch() {
  if (dispatchModalState === 'dispatched') {
    const id = $('x10-dispatch-id')?.textContent;
    const record = x10History.find(item => item.manifestId === id);
    if (record) x10PrintManifest(record,'DISPATCHED');
    return;
  }
  const preview = dispatchModalState === 'preview' && x11PendingDispatch ? Object.assign({},x11PendingDispatch) : x10Snapshot();
  preview.manifestId = 'PRE-' + preview.manifestId;
  preview.status = 'PRE-DISPATCH';
  x10PrintManifest(preview,'PRE-DISPATCH');
}
function x10BindFeatures() {
  x10LoadHistory();
  const donut = $('x10-donut');
  if (donut) {
    donut.addEventListener('click',event => {
      const metricButton = event.target instanceof Element ? event.target.closest('[data-x10-metric]') : null;
      if (metricButton && donut.contains(metricButton)) {
        x10Metric = metricButton.dataset.x10Metric === 'cost' ? 'cost' : 'weight';
        x10RenderDonut();
        return;
      }
      const legend = event.target instanceof Element ? event.target.closest('.x10-legend-row') : null;
      if (legend && donut.contains(legend)) {
        x10HighlightedCategory = x10HighlightedCategory === legend.dataset.x10Category ? '' : legend.dataset.x10Category;
        x10SetHighlight(x10HighlightedCategory);
      }
    });
    donut.addEventListener('pointerover',event => {
      const row = event.target instanceof Element ? event.target.closest('.x10-legend-row') : null;
      if (row && donut.contains(row)) { x10HighlightedCategory = row.dataset.x10Category || ''; x10SetHighlight(x10HighlightedCategory); }
    });
    donut.addEventListener('pointerout',event => {
      const row = event.target instanceof Element ? event.target.closest('.x10-legend-row') : null;
      if (row && donut.contains(row) && (!event.relatedTarget || !row.contains(event.relatedTarget))) { x10HighlightedCategory = ''; x10SetHighlight(''); }
    });
    donut.addEventListener('focusin',event => {
      const row = event.target instanceof Element ? event.target.closest('.x10-legend-row') : null;
      if (row && donut.contains(row)) { x10HighlightedCategory = row.dataset.x10Category || ''; x10SetHighlight(x10HighlightedCategory); }
    });
    donut.addEventListener('focusout',event => {
      const row = event.target instanceof Element ? event.target.closest('.x10-legend-row') : null;
      if (row && donut.contains(row) && (!event.relatedTarget || !donut.contains(event.relatedTarget))) { x10HighlightedCategory = ''; x10SetHighlight(''); }
    });
  }
  const history = $('x10-history');
  if (history) history.addEventListener('click',event => {
    const clearButton = event.target instanceof Element ? event.target.closest('#x10-history-clear') : null;
    if (clearButton) { x10ClearHistory(clearButton); return; }
    const row = event.target instanceof Element ? event.target.closest('[data-x10-manifest-id]') : null;
    if (row) {
      const record = x10History.find(item => item.manifestId === row.dataset.x10ManifestId);
      if (record) x10OpenManifest(record);
    }
  });
  const viewer = $('x10-manifest-view');
  if (viewer) viewer.addEventListener('click',event => {
    const close = event.target instanceof Element ? event.target.closest('#x10-view-close, #x10-view-close-top') : null;
    if (close || event.target === viewer) x10CloseManifest();
  });
  on('x10-view-print','click',() => { if (x10ViewerRecord) x10PrintManifest(x10ViewerRecord,x10ViewerRecord.status); });
  on('x10-print-dispatch','click',x10PrintCurrentDispatch);
  on('x10-guided-demo','click',x10StartTour);
  const tour = $('x10-tour');
  if (tour) tour.addEventListener('click',event => {
    const button = event.target instanceof Element ? event.target.closest('[data-x10-tour-action]') : null;
    if (button && tour.contains(button)) x10HandleTourAction(button.dataset.x10TourAction);
  });
  x12AddGlobalListener(document, 'keydown',event => {
    const dialog = $('x10-manifest-view'), tourDialog = $('x10-tour');
    if (event.key === 'Tab' && dialog && !dialog.hidden) x12TrapFocus(event, dialog);
    if (tourDialog && !tourDialog.hidden && tourDialog.contains(document.activeElement) && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault(); x10HandleTourAction(event.key === 'ArrowRight' ? 'next' : 'back');
    }
  },true);
  x12AddGlobalListener(window, 'afterprint',() => setHidden('x10-print-root',true));
}
x11BindFeatures();
x10BindFeatures();
// End of Smart-Trolley X10 browser-only features.
