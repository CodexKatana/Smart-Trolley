import { DEFAULT_CONFIG, LIMITS, SHIFT_PRESETS } from './constants.js';
import { analyzeTrolley, evaluateTrolley, getCatalog, getHealth } from './api.js';
import { createStorage } from './storage.js';
import { createDialogController } from './modals.js';
import { bindNavigation, showView } from './features/navigation.js';
import { bindShifts } from './features/shifts.js';
import { bindScanning } from './features/scanning.js';
import { bindLiveOps } from './features/liveOps.js';
import { bindCamera } from './features/camera.js';
import { bindAdvisor } from './features/advisor.js';
import { bindSettings } from './features/settings.js';
import { bindDispatch } from './features/dispatch.js';
import { bindExports } from './features/exports.js';
import { bindAnalytics } from './features/analytics.js';
import { bindCommandPalette } from './features/commandPalette.js';
import { bindTour } from './features/tour.js';
import { bindEffects } from './features/fx.js';
import { bindSopAccordions, syncSopAccordions } from './views/sop.js';
import { renderCommand } from './views/command.js';
import { populateCatalog, renderCatalog, renderProductPreview } from './views/catalog.js';
import { appendJournal, renderJournal, renderZones } from './views/floor.js';
import { syncSettings } from './views/settings.js';
import { applyReducedMotion, setText } from './utils.js';

function createTimerRegistry() {
  const timeouts = new Set(), intervals = new Set();
  function timeout(callback, delay) {
    let handle;
    handle = window.setTimeout(() => { timeouts.delete(handle); callback(); }, delay);
    timeouts.add(handle);
    return handle;
  }
  function clearTimeoutHandle(handle) { if (handle == null) return; window.clearTimeout(handle); timeouts.delete(handle); }
  function interval(callback, delay) { const handle = window.setInterval(callback, delay); intervals.add(handle); return handle; }
  function clearIntervalHandle(handle) { if (handle == null) return; window.clearInterval(handle); intervals.delete(handle); }
  function clearAll() { timeouts.forEach(window.clearTimeout); intervals.forEach(window.clearInterval); timeouts.clear(); intervals.clear(); }
  return { timeout, clearTimeout: clearTimeoutHandle, interval, clearInterval: clearIntervalHandle, clearAll };
}

function createApp() {
  const storage = createStorage();
  const preferences = storage.readPreferences();
  const presetA = SHIFT_PRESETS[0];
  const timers = createTimerRegistry();
  const app = {
    state: { maxWeightKg: preferences.maxWeightKg ?? DEFAULT_CONFIG.maxWeightKg, maxBudget: preferences.maxBudget ?? DEFAULT_CONFIG.maxBudget, contextNote: preferences.contextNote ?? DEFAULT_CONFIG.contextNote, items: [] }, catalog: [], metrics: null, alerts: [], activeView: 'command', activeFilter: 'All',
    shiftLabel: preferences.shiftLabel || presetA.label, initialBeepEnabled: preferences.beepEnabled !== false, journal: [], journalLog: [], mutationPending: false, summaryPending: false,
    unscannedDrop: false, shiftRunning: false, shiftToken: 0, initializing: true, reducedMotion: preferences.reducedMotion ?? Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches),
    lastCriticalSignature: '', features: {}, storage, timers, healthTimer: null, clockTimer: null, toastTimer: null, latencyPending: false,
    preferences() { return { shiftLabel: app.shiftLabel, reducedMotion: app.reducedMotion, beepEnabled: app.features.beep?.isEnabled() ?? app.initialBeepEnabled, maxWeightKg: app.state.maxWeightKg, maxBudget: app.state.maxBudget, contextNote: app.state.contextNote }; },
    currentState() { return { maxWeightKg: app.state.maxWeightKg, maxBudget: app.state.maxBudget, contextNote: app.state.contextNote, items: app.state.items.map(item => ({ ...item })) }; },
    currentConfig() { return { maxWeightKg: app.state.maxWeightKg, maxBudget: app.state.maxBudget, contextNote: app.state.contextNote }; },
    setTimeout: timers.timeout, clearTimeout: timers.clearTimeout, setInterval: timers.interval, clearInterval: timers.clearInterval,
    evaluate: null, analyze: null, syncSettings: () => syncSettings(app),
    syncJournalAndItems() { renderJournal(app); renderCommand(app); },
    showView: name => { const changed = app.activeView !== name; showView(app, name); if (changed) { app.features.fx?.close(false); app.features.fx?.transitionPage(); } }, showError: message => showError(app, message), clearError: () => clearError(), toast: message => showToast(app, message),
    refreshMutationState() { setMutationPending(app, app.mutationPending); },
    addJournal: message => appendJournal(app, message), renderAll: () => renderAll(app), resetTrolley: message => resetTrolley(app, message)
  };
  return app;
}

function renderAll(app) {
  if (!app.metrics) return;
  renderCommand(app);
  renderCatalog(app);
  renderZones(app);
  renderJournal(app);
  app.features.analytics?.refresh(app.lastAction || '', app.sequence || 0);
  app.features.fx?.syncCriticalState();
  if (app.mutationPending) setMutationPending(app, true);
}

function setMutationPending(app, pending) {
  app.mutationPending = pending;
  document.querySelectorAll('.mutation').forEach(button => {
    if (button.dataset.idleHtml === undefined) button.dataset.idleHtml = button.innerHTML;
    button.disabled = pending || app.shiftRunning;
    if (pending) { button.setAttribute('aria-busy', 'true'); if (button.dataset.busyLabel) button.textContent = button.dataset.busyLabel; }
    else { button.removeAttribute('aria-busy'); button.innerHTML = button.dataset.idleHtml; }
  });
  document.querySelectorAll('[data-guidance], #advisorGenerate, #advisorRefresh, .x11-shift-option, .x11-palette-option').forEach(button => { button.disabled = pending || app.summaryPending; });
}

async function evaluate(app, action, extra = {}, journalMessage = '') {
  if (app.mutationPending) return null;
  setMutationPending(app, true);
  clearError();
  try {
    const body = { action, ...(action === 'reset' ? {} : { state: app.currentState() }), ...extra };
    const { payload } = await evaluateTrolley(body);
    if (!payload.state || !payload.metrics || !Array.isArray(payload.alerts)) throw new Error('The server returned an incomplete trolley evaluation.');
    Object.assign(app.state, payload.state);
    app.metrics = payload.metrics;
    app.alerts = payload.alerts;
    app.lastAction = action;
    app.sequence = (app.sequence || 0) + 1;
    if (action === 'reset' && !app.initializing) app.features.fx?.onReset();
    document.getElementById('dispatchBlock').hidden = true;
    if (action === 'reset') { app.unscannedDrop = false; document.getElementById('refusalBanner').hidden = true; }
    app.syncSettings();
    if (journalMessage) app.addJournal(journalMessage);
    if (app.alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS') && !app.lastCompatibilityAlert) app.features.beep?.play('alert');
    app.lastCompatibilityAlert = app.alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS');
    app.renderAll();
    return payload;
  } catch (error) { if (journalMessage) app.addJournal(`${journalMessage} · failed`); throw error; }
  finally { setMutationPending(app, false); }
}

async function resetTrolley(app, message = 'Reset trolley to default limits') {
  if (app.mutationPending) return;
  try {
    const result = await app.evaluate('reset', {}, message);
    if (!result) return;
    app.storage.writePreferences(app.preferences());
    setText(document.getElementById('advisorText'), 'Trolley reset. Generate a new shift recommendation when items are added.');
    setText(document.getElementById('advisorSource'), 'READY WHEN YOU ARE');
    app.toast('Trolley reset to default limits.');
  } catch (error) { app.showError(error.message); }
}

function showError(app, message) {
  setText(document.getElementById('errorMessage'), message);
  document.getElementById('errorBanner').hidden = false;
  const configError = document.getElementById('x12-config-validation');
  if (configError && /maxWeightKg|maxBudget/i.test(message)) { configError.textContent = message; configError.hidden = false; }
}

function clearError() {
  document.getElementById('errorBanner').hidden = true;
  document.getElementById('errorMessage').textContent = '';
  document.getElementById('scanInlineMessage').hidden = true;
}

function showToast(app, message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  app.clearTimeout(app.toastTimer);
  app.toastTimer = app.setTimeout(() => toast.classList.remove('show'), LIMITS.toastMs);
}

function setConnection(connected) {
  const connection = document.getElementById('connection');
  if (connection) { connection.innerHTML = `<i></i> API ${connected ? 'CONNECTED' : 'OFFLINE'}`; connection.classList.toggle('connected', connected); connection.classList.toggle('disconnected', !connected); }
  const live = document.querySelector('.sidebar-live b');
  const description = document.querySelector('.sidebar-live small');
  if (live) live.textContent = connected ? 'API CONNECTED' : 'API OFFLINE';
  if (description) description.textContent = connected ? 'Operations service online' : 'Cannot reach operations service';
}

function updateClock() {
  setText(document.getElementById('clockText'), new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()));
  setText(document.getElementById('sessionDate'), new Intl.DateTimeFormat(undefined, { month: 'short', day: '2-digit' }).format(new Date()).toUpperCase());
}

async function pollHealth(app) {
  if (app.latencyPending) return;
  app.latencyPending = true;
  try {
    const { payload, latencyMs } = await getHealth();
    setText(document.getElementById('apiLatency'), `${latencyMs} ms`);
    setText(document.getElementById('apiLatencyState'), payload.status === 'healthy' ? 'Healthy' : 'Responding');
    document.querySelector('.latency-readout')?.setAttribute('data-state', latencyMs >= 800 ? 'slow' : 'online');
    setConnection(payload.status === 'healthy');
  } catch {
    setText(document.getElementById('apiLatency'), '— ms');
    setText(document.getElementById('apiLatencyState'), 'Unavailable');
    document.querySelector('.latency-readout')?.setAttribute('data-state', 'offline');
    setConnection(false);
  } finally { app.latencyPending = false; }
}

function startTimers(app) {
  if (!app.clockTimer) { updateClock(); app.clockTimer = app.setInterval(updateClock, LIMITS.clockMs); }
  if (!document.hidden && !app.healthTimer) { void pollHealth(app); app.healthTimer = app.setInterval(() => void pollHealth(app), LIMITS.healthMs); }
}

function stopTimers(app) {
  app.clearInterval(app.clockTimer); app.clearInterval(app.healthTimer);
  app.clockTimer = null; app.healthTimer = null;
}

function portalDialogs() {
  const nodes = [document.getElementById('liveCamShade'), document.getElementById('liveCamDrawer'), document.getElementById('manifestDialog'), document.getElementById('x11-command-palette'), document.getElementById('x10-manifest-view'), document.getElementById('x10-tour-ring'), document.getElementById('x10-tour'), document.getElementById('x10-print-root')];
  nodes.forEach(node => { if (node) document.body.appendChild(node); });
}

async function loadData(app) {
  const { payload } = await getCatalog();
  if (!Array.isArray(payload.catalog)) throw new Error('The server returned an invalid SKU catalog.');
  app.catalog = payload.catalog;
  populateCatalog(app.catalog);
  renderCatalog(app);
  renderProductPreview(app);
  const savedConfig = app.currentConfig();
  await app.evaluate('reset', {}, 'Session ready');
  const changed = savedConfig.maxWeightKg !== DEFAULT_CONFIG.maxWeightKg || savedConfig.maxBudget !== DEFAULT_CONFIG.maxBudget || savedConfig.contextNote !== DEFAULT_CONFIG.contextNote;
  if (changed) await app.evaluate('updateConfig', { config: savedConfig, shiftLabel: app.shiftLabel }, 'Restored saved limits and shift context');
  setConnection(true);
}

function bindCore(app) {
  document.getElementById('dismissError')?.addEventListener('click', clearError);
  document.getElementById('catalogSearch')?.addEventListener('input', () => renderCatalog(app));
  document.getElementById('categoryFilters')?.addEventListener('click', event => {
    const button = event.target.closest('[data-category]');
    if (!button) return;
    app.activeFilter = button.dataset.category;
    renderCatalog(app);
  });
  document.addEventListener('pointerdown', event => { if (event.target.closest('button')) app.features.beep?.prime(); }, true);
  document.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key) && event.target.closest('button, input')) app.features.beep?.prime(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { app.clearInterval(app.healthTimer); app.healthTimer = null; } else if (!app.healthTimer) startTimers(app); });
  window.addEventListener('pagehide', () => { app.features.camera.close(false); app.features.liveOps.stop(''); app.features.tour.close(); stopTimers(app); app.timers.clearAll(); app.features.beep.close(); });
  window.addEventListener('pageshow', event => { if (event.persisted) { startTimers(app); app.renderAll(); } });
  document.getElementById('reducedMotion').checked = app.reducedMotion;
  applyReducedMotion(app.reducedMotion);
}

async function initialize() {
  const app = createApp();
  window.addEventListener('pageshow', () => window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' })), { once: true });
  app.dialogs = createDialogController(document.querySelector('.app-frame'));
  app.evaluate = (action, extra, message) => evaluate(app, action, extra, message);
  app.analyze = body => analyzeTrolley(body);
  portalDialogs();
  bindLiveOps(app);
  bindEffects(app);
  if (app.features.beep && !app.initialBeepEnabled) app.features.beep.setEnabled(false);
  bindAnalytics(app);
  bindDispatch(app);
  bindExports(app);
  bindCamera(app);
  bindTour(app, app.dialogs);
  bindCommandPalette(app);
  bindShifts(app);
  bindScanning(app);
  bindAdvisor(app);
  bindSettings(app);
  bindSopAccordions();
  bindNavigation(app);
  bindCore(app);
  syncSopAccordions();
  app.showView('command');
  startTimers(app);
  try { await loadData(app); app.initializing = false; app.features.fx?.syncCriticalState(); }
  catch (error) { app.initializing = false; setConnection(false); showError(app, `Could not connect to the Smart-Trolley API: ${error.message}`); setText(document.getElementById('catalogCount'), 'CATALOG UNAVAILABLE'); }
}

if (typeof document !== 'undefined') void initialize();
