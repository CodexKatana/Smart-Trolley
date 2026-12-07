'use strict';

const $ = id => document.getElementById(id);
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
let cameraSimulator = false;
let cameraScanIndex = 0;
let beepEnabled = true;
let audioContext = null;
let laserTimer = null;
let dispatchModalState = 'closed';
let reducedMotionUserChoice = false;
let reducedMotionQuery = null;
const journal = [];
const categories = ['All', 'Mechanical', 'Electrical', 'Chemical/Hazmat', 'Packaging', 'Safety'];
const money = value => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const number = (value, digits = 2) => Number(value).toLocaleString('en-US', { maximumFractionDigits: digits });
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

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
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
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
  clearTimeout(laserTimer);
  laserTimer = setTimeout(() => bar.classList.remove('scanning'), 950);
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
    setHidden('dispatchBlock', true);
    if (action === 'reset') {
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
}
function addJournal(message) {
  journal.push({ message, time: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date()) });
  if (journal.length > 80) journal.shift();
  renderJournal();
}
function showView(name) {
  const active = $(`view-${name}`);
  if (!active) return;
  activeView = name;
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === active.id));
  document.querySelectorAll('.nav-link').forEach(button => button.classList.toggle('active', button.dataset.view === name));
  setText('viewCrumb', active.dataset.title || 'Operations');
  closeDrawer();
  window.scrollTo({ top: 0, behavior: document.body.classList.contains('reduced-motion') ? 'instant' : 'smooth' });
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
  clearTimeout(shiftTimer);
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
      shiftTimer = setTimeout(next, 1200);
    } catch (error) {
      showError(error.message);
      stopLiveShift('Live Shift stopped after an API error.');
    }
  };
  next();
}
async function openLiveCam() {
  const drawer = $('liveCamDrawer'), shade = $('liveCamShade'), button = $('liveCamButton');
  if (!drawer || !shade) return;
  setHidden('liveCamDrawer', false);
  setHidden('liveCamShade', false);
  button?.setAttribute('aria-expanded', 'true');
  setText('liveCamStatus', 'Requesting camera access…');
  addJournal('Live Cam opened');
  const video = $('liveCamVideo');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable in this browser context.');
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    if (!drawer || drawer.hidden) { cameraStream.getTracks().forEach(track => track.stop()); cameraStream = null; return; }
    if (video) { video.srcObject = cameraStream; video.hidden = false; }
    setHidden('liveCamSimulator', true);
    setText('liveCamMode', 'Live camera');
    setText('liveCamStatus', 'Camera connected. Use Scan Detected Part to verify the next catalog item.');
    cameraSimulator = false;
  } catch (error) {
    cameraSimulator = true;
    if (video) { video.srcObject = null; video.hidden = true; }
    setHidden('liveCamSimulator', false);
    setText('liveCamMode', 'Simulator mode');
    setText('liveCamStatus', `Camera unavailable; the scan simulator is ready. ${error.name === 'NotAllowedError' ? 'Camera permission was declined.' : ''}`.trim());
  }
  $('closeLiveCamButton')?.focus();
}
function closeLiveCam() {
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;
  const video = $('liveCamVideo');
  if (video) { video.pause?.(); video.srcObject = null; video.hidden = true; }
  setHidden('liveCamDrawer', true);
  setHidden('liveCamShade', true);
  $('liveCamButton')?.setAttribute('aria-expanded', 'false');
  if (cameraSimulator) setText('liveCamStatus', 'Camera is ready for a scan.');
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
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `smart-trolley-pick-slip-${stamp.toISOString().slice(0, 10)}.txt`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    showToast('Pick Slip downloaded.');
  } catch (error) { showError(error.message); }
}
function dispatchBlock(reason) {
  setText('dispatchBlockReason', reason);
  setHidden('dispatchBlock', false);
  $('dispatchBlock')?.scrollIntoView({ behavior: document.body.classList.contains('reduced-motion') ? 'instant' : 'smooth', block: 'center' });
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
document.addEventListener('pointerdown', event => { if (event.target instanceof Element && event.target.closest('button')) primeAudio(); }, true);
document.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof Element && event.target.closest('button, input')) primeAudio(); }, true);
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
document.addEventListener('toggle', event => {
  const details = event.target;
  if (!(details instanceof HTMLDetailsElement) || !details.matches('.sop-item')) return;
  const indicator = details.querySelector('summary>i');
  if (indicator) indicator.textContent = details.open ? '−' : '＋';
  const summary = details.querySelector('summary');
  if (summary) summary.setAttribute('aria-expanded', String(details.open));
}, true);

window.addEventListener('resize', () => {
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
document.addEventListener('keydown', event => { if (event.key === 'Escape') { closeDrawer(); closeLiveCam(); } });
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
    if (reason) {
      dispatchBlock(reason);
      return;
    }
    fillManifest();
    dispatchModalState = 'dispatched';
    setText('manifestEyebrow', 'DISPATCH CONTROL · MANIFEST READY');
    setText('manifestTitle', 'Pick Dispatched — Manifest Ready');
    setText('manifestSubtitle', 'The live trolley state was verified. Review this manifest, then start a fresh pick when ready.');
    setHidden('cancelDispatchButton', true);
    setHidden('confirmDispatchButton', true);
    setHidden('freshPickButton', false);
    $('manifestDialog')?.showModal();
    addJournal('Pick dispatched · manifest ready');
    showToast('Pick dispatched. Manifest ready.');
  } catch (error) { showError(error.message); }
});
on('confirmDispatchButton', 'click', async () => {
  if (mutationPending || shiftRunning || dispatchModalState !== 'preview') return;
  try {
    const live = await evaluate('updateConfig', { config: { maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote } });
    if (!live) return;
    const reason = dispatchReason();
    if (reason) {
      $('manifestDialog')?.close();
      dispatchModalState = 'closed';
      dispatchBlock(reason);
      return;
    }
    fillManifest();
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
});
on('manifestDialog', 'close', () => {
  if (dispatchModalState === 'preview') addJournal('Dispatch confirmation cancelled');
  dispatchModalState = 'closed';
});
on('freshPickButton', 'click', async () => {
  if (mutationPending) return;
  try {
    const result = await evaluate('reset', {}, 'Started a fresh pick');
    if (result) {
      $('manifestDialog')?.close();
      setText('advisorText', 'Fresh pick started. Add items to generate a new operational recommendation.');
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
  } catch (error) { showError(error.message); }
});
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
  requestAnimationFrame(() => $('activeAlerts')?.scrollIntoView({ behavior: document.body.classList.contains('reduced-motion') ? 'instant' : 'smooth', block: 'center' }));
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
reducedMotionQuery?.addEventListener?.('change', event => { if (!reducedMotionUserChoice) applyReducedMotion(event.matches); });
function syncSopStates() {
  document.querySelectorAll('.sop-item').forEach(details => {
    const summary = details.querySelector('summary');
    const indicator = details.querySelector('summary>i');
    summary?.setAttribute('aria-expanded', String(details.open));
    if (indicator) indicator.textContent = details.open ? '−' : '＋';
  });
}

async function start() {
  updateClock();
  clockTimer = setInterval(updateClock, 30000);
  syncSopStates();
  showView(activeView);
  try {
    await loadCatalog();
    // Startup uses a no-item reset request, never an empty add request.
    await evaluate('reset', {}, 'Session ready');
    setConnection(true);
  } catch (error) {
    setConnection(false);
    showError(`Could not connect to the Smart-Trolley API: ${error.message}`);
    setText('catalogCount', 'CATALOG UNAVAILABLE');
  }
  pollApiHealth();
  healthTimer = setInterval(pollApiHealth, 6000);
}
window.addEventListener('beforeunload', () => {
  clearInterval(clockTimer);
  clearInterval(healthTimer);
  clearTimeout(shiftTimer);
  clearTimeout(laserTimer);
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;
});
start();
