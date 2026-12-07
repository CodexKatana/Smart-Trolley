'use strict';

const $ = id => document.getElementById(id);
const DEFAULTS = { maxWeightKg: 100, maxBudget: 1000, contextNote: '', items: [] };
const state = { ...DEFAULTS, items: [] };
let catalog = [];
let metrics = null;
let alerts = [];
let activeFilter = 'All';
let activeView = 'command';
let mutationPending = false;
let summaryPending = false;
let unscannedDrop = false;
let selectedGuidance = '';
let toastTimer;
const journal = [];
const categories = ['All', 'Mechanical', 'Electrical', 'Chemical/Hazmat', 'Packaging', 'Safety'];
const money = value => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const number = (value, digits = 2) => Number(value).toLocaleString('en-US', { maximumFractionDigits: digits });
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const payload = await response.json().catch(() => ({ ok: false, error: 'The server returned an unreadable response.' }));
  if (!response.ok || payload.ok === false) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}
function showError(message) { $('errorMessage').textContent = message; $('errorBanner').hidden = false; }
function clearError() { $('errorBanner').hidden = true; $('errorMessage').textContent = ''; }
function showToast(message) { const toast = $('toast'); toast.textContent = message; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2200); }
function currentState() { return { maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote, items: state.items.map(item => ({ ...item })) }; }
function setMutationPending(pending) {
  mutationPending = pending;
  document.querySelectorAll('.mutation').forEach(button => {
    button.disabled = pending;
    if (button.dataset.idleHtml === undefined) button.dataset.idleHtml = button.innerHTML;
    const busyLabel = button.dataset.busyLabel;
    if (pending && busyLabel) button.textContent = busyLabel;
    else if (!pending) button.innerHTML = button.dataset.idleHtml;
    button.setAttribute('aria-busy', String(pending));
  });
}
async function evaluate(action, extra = {}, journalMessage = '') {
  if (mutationPending) return null;
  setMutationPending(true);
  clearError();
  try {
    const payload = { action, ...(action === 'reset' ? {} : { state: currentState() }), ...extra };
    const result = await api('/api/trolley/evaluate', { method: 'POST', body: JSON.stringify(payload) });
    Object.assign(state, result.state);
    metrics = result.metrics;
    alerts = result.alerts;
    $('dispatchBlock').hidden = true;
    if (action === 'reset') {
      unscannedDrop = false;
      $('refusalBanner').hidden = true;
    }
    syncSettings();
    renderAll();
    if (journalMessage) addJournal(journalMessage);
    return result;
  } catch (error) {
    if (journalMessage) addJournal(`${journalMessage} · failed`);
    throw error;
  } finally { setMutationPending(false); }
}
function syncSettings() {
  $('settingsWeight').value = state.maxWeightKg;
  $('settingsBudget').value = state.maxBudget;
  $('settingsContext').value = state.contextNote;
  $('advisorContext').value = state.contextNote;
}
function renderMetrics() {
  if (!metrics) return;
  $('totalItems').innerHTML = `${number(metrics.totalItems, 2)}<small>units</small>`;
  $('skuCount').textContent = `${state.items.length} ${state.items.length === 1 ? 'SKU' : 'SKUs'} in trolley`;
  $('weightValue').textContent = number(metrics.totalWeightKg, 3);
  $('weightMax').textContent = number(state.maxWeightKg, 3);
  $('weightPct').textContent = `${number(metrics.weightUtilizationPct, 1)}%`;
  $('weightRemaining').textContent = `${number(metrics.remainingWeightKg, 3)} kg`;
  setProgress('weightProgress', metrics.weightUtilizationPct);
  $('costValue').textContent = money(metrics.totalCost);
  $('budgetMax').textContent = money(state.maxBudget);
  $('budgetPct').textContent = `${number(metrics.budgetUtilizationPct, 1)}%`;
  $('budgetRemaining').textContent = money(metrics.remainingBudget);
  setProgress('budgetProgress', metrics.budgetUtilizationPct);
  const badge = $('statusBadge');
  badge.textContent = metrics.status;
  badge.className = `status-badge ${metrics.status === 'WITHIN_LIMIT' ? 'status-within' : metrics.status === 'NEAR_LIMIT' ? 'status-near' : 'status-exceeded'}`;
  $('statusCaption').textContent = metrics.status === 'LIMIT_EXCEEDED' ? 'One or more configured limits exceeded.' : metrics.status === 'NEAR_LIMIT' ? 'Approaching a configured operating limit.' : 'Within configured operating limits.';
  $('alertCount').textContent = alerts.length;
  const activeAlertCount = alerts.length + (unscannedDrop ? 1 : 0);
  $('quickbarAlertCount').textContent = activeAlertCount;
  $('quickbarAlerts').classList.toggle('has-alerts', alerts.length > 0);
  $('quickbar').classList.toggle('has-alerts', activeAlertCount > 0);
  $('alertSummary').textContent = alerts.length ? `${alerts.length} rule ${alerts.length === 1 ? 'check needs' : 'checks need'} attention.` : 'Rules are checked on every update.';
  $('alertsList').innerHTML = alerts.length ? alerts.map(alert => `<div class="alert-item ${alert.severity === 'error' ? 'error' : 'warning'}"><span>${alert.severity === 'error' ? '!' : '△'}</span><span>${escapeHtml(alert.message)}</span></div>`).join('') : '<div class="empty-alert">✓ &nbsp; No active alerts. The pick is clear.</div>';
  renderOpticalStatus();
}
function renderOpticalStatus() {
  if (!metrics) return;
  const hazmatAlert = alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS');
  const refused = unscannedDrop || metrics.status === 'LIMIT_EXCEEDED' || hazmatAlert;
  const caution = !refused && (metrics.status === 'NEAR_LIMIT' || alerts.length > 0);
  const mode = refused ? 'alert' : caution ? 'near' : 'ready';
  const bar = $('opticalBar');
  bar.dataset.opticalState = mode;
  $('opticalLabel').textContent = mode === 'alert' ? 'ALERT / REFUSED' : mode === 'near' ? 'NEAR LIMIT' : 'READY / VERIFIED';
  $('opticalSignal').textContent = mode === 'alert' ? 'HOLD' : mode === 'near' ? 'CAUTION' : 'LIVE';
  $('opticalDetail').textContent = unscannedDrop ? 'Unscanned drop detected · dispatch hold active' : hazmatAlert ? 'Hazmat compatibility alert · verify segregation' : metrics.status === 'LIMIT_EXCEEDED' ? 'Configured trolley limit exceeded · resolve before dispatch' : caution ? 'Capacity approaching operating threshold' : 'Scan station clear · all picked items accounted for';
}
function setProgress(id, percentage) {
  const bar = $(id);
  bar.style.width = `${Math.max(0, Math.min(100, percentage))}%`;
  bar.className = percentage > 100 ? 'danger' : percentage >= 80 ? 'warn' : '';
}
function renderItems() {
  const body = $('itemsBody');
  $('lineCount').textContent = `${state.items.length} ${state.items.length === 1 ? 'LINE' : 'LINES'}`;
  $('tableSubtitle').textContent = state.items.length ? `${$('shiftLabel').value || 'Active trolley'} · live pick list` : 'Your active pick list.';
  if (!state.items.length) {
    body.innerHTML = '<tr><td colspan="5" class="empty-row">Nothing on the trolley yet. Add your first item above.</td></tr>';
    $('tableTotal').textContent = '—';
    return;
  }
  body.innerHTML = state.items.map((line, index) => {
    const product = catalog.find(item => item.sku === line.sku);
    if (!product) return '';
    return `<tr><td><div class="item-info"><span class="item-avatar">${escapeHtml(product.sku.slice(0, 2))}</span><div><div class="item-name" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</div><div class="item-meta">${escapeHtml(product.sku)} · <span class="category-chip">${escapeHtml(product.category)}</span> <span class="hazard-chip">${escapeHtml(product.hazardClass)}</span></div></div></div></td><td class="qty-cell">× ${number(line.quantity, 3)}</td><td class="weight-cell">${number(product.unitWeightKg * line.quantity, 3)} kg</td><td class="cost-cell">${money(product.unitCost * line.quantity)}</td><td><button class="remove-button mutation" data-busy-label="…" type="button" data-index="${index}" aria-label="Remove ${escapeHtml(product.name)}">×</button></td></tr>`;
  }).join('');
  $('tableTotal').textContent = `${number(metrics.totalItems, 2)} units · ${number(metrics.totalWeightKg, 3)} kg · ${money(metrics.totalCost)}`;
  body.querySelectorAll('.remove-button').forEach(button => button.addEventListener('click', async () => {
    if (mutationPending) return;
    const item = state.items[Number(button.dataset.index)];
    if (!item) return;
    try { await evaluate('remove', { item: { sku: item.sku, quantity: item.quantity } }, `Removed ${item.quantity} × ${item.sku}`); }
    catch (error) { showError(error.message); }
  }));
}
function renderCatalog() {
  const query = $('catalogSearch').value.trim().toLowerCase();
  const filtered = catalog.filter(item => (activeFilter === 'All' || item.category === activeFilter) && `${item.sku} ${item.name} ${item.category} ${item.hazardClass}`.toLowerCase().includes(query));
  $('catalogGrid').innerHTML = filtered.length ? filtered.map(item => `<article class="panel catalog-card"><div class="catalog-card-top"><span class="category-chip">${escapeHtml(item.category)}</span><span class="sku-code">${escapeHtml(item.sku)}</span></div><h2>${escapeHtml(item.name)}</h2><div class="catalog-specs"><span><small>UNIT WEIGHT</small><b>${number(item.unitWeightKg, 3)} kg</b></span><span><small>UNIT COST</small><b>${money(item.unitCost)}</b></span><span><small>HAZARD CLASS</small><b class="hazard-chip">${escapeHtml(item.hazardClass)}</b></span></div><button class="button primary catalog-add mutation" data-busy-label="Adding…" type="button" data-sku="${escapeHtml(item.sku)}">＋ Add 1 to Trolley</button></article>`).join('') : '<div class="panel no-results">No products match those filters.</div>';
  $('catalogGrid').querySelectorAll('.catalog-add').forEach(button => button.addEventListener('click', async () => {
    try { await evaluate('add', { item: { sku: button.dataset.sku, quantity: 1 } }, `Added 1 × ${button.dataset.sku} from catalog`); showToast('Added to active trolley.'); }
    catch (error) { showError(error.message); }
  }));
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
  $('journalCount').textContent = journal.length;
  $('journalList').innerHTML = journal.length ? journal.slice().reverse().map(entry => `<div class="journal-entry"><strong>${escapeHtml(entry.message)}</strong><small>${escapeHtml(entry.time)} · ${escapeHtml($('shiftLabel').value || 'Active shift')}</small></div>`).join('') : '<div class="journal-empty">No actions yet. Scan or add an item to begin.</div>';
}
function renderAll() {
  if (!metrics) return;
  renderMetrics(); renderItems(); renderZones(); renderCatalog(); renderJournal();
}
function addJournal(message) {
  journal.push({ message, time: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date()) });
  if (journal.length > 80) journal.shift();
  renderJournal();
}
function showView(name) {
  if (!document.getElementById(`view-${name}`)) return;
  activeView = name;
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
  document.querySelectorAll('.nav-link').forEach(button => button.classList.toggle('active', button.dataset.view === name));
  $('viewCrumb').textContent = document.getElementById(`view-${name}`).dataset.title;
  closeDrawer();
  window.scrollTo({ top: 0, behavior: document.body.classList.contains('reduced-motion') ? 'instant' : 'smooth' });
}
function closeDrawer() { $('sidebar').classList.remove('open'); $('drawerShade').classList.remove('visible'); $('sidebarToggle').setAttribute('aria-expanded', 'false'); $('sidebarToggle').setAttribute('aria-label', 'Open navigation'); }
async function loadCatalog() {
  const response = await api('/api/catalog');
  catalog = response.catalog;
  $('catalogCount').textContent = `${catalog.length} SKUs SYNCED`;
  $('catalogHeadingCount').textContent = `${catalog.length} PRODUCTS`;
  $('skuSelect').innerHTML = '<option value="">Choose a product…</option>' + catalog.map(item => `<option value="${escapeHtml(item.sku)}">${escapeHtml(item.sku)} — ${escapeHtml(item.name)} · ${escapeHtml(item.category)} · ${number(item.unitWeightKg, 3)} kg · ${money(item.unitCost)} · ${escapeHtml(item.hazardClass)}</option>`).join('');
  $('categoryFilters').innerHTML = categories.map(category => `<button type="button" class="filter-pill ${category === activeFilter ? 'active' : ''}" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join('');
  $('categoryFilters').querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    activeFilter = button.dataset.category;
    $('categoryFilters').querySelectorAll('button').forEach(pill => pill.classList.toggle('active', pill === button));
    renderCatalog();
  }));
  renderCatalog();
}
function renderProductPreview() {
  const sku = $('manualSku').value.trim() || $('skuSelect').value;
  const product = catalog.find(item => item.sku === sku);
  $('selectedProduct').innerHTML = product ? `<span class="preview-name">${escapeHtml(product.name)} · ${escapeHtml(product.category)}</span><span class="preview-stats">${number(product.unitWeightKg, 3)} kg · ${money(product.unitCost)} · ${escapeHtml(product.hazardClass)}</span>` : 'Select a SKU to see its details.';
}
async function runQuickScan() {
  if (mutationPending) return;
  const scanItems = [{ sku: 'MTR-075', quantity: 1 }, { sku: 'CLN-ALK5', quantity: 2 }, { sku: 'BOX-4040', quantity: 4 }, { sku: 'PPE-NITR', quantity: 6 }];
  try {
    // Always send a concrete list of known SKUs. Quick Scan never reads the editable SKU field.
    const result = await evaluate('quickScan', { items: scanItems }, `Quick scan loaded ${scanItems.length} demo SKUs`);
    if (result && unscannedDrop) { unscannedDrop = false; $('refusalBanner').hidden = true; renderAll(); }
    showToast('Quick Scan loaded. Review the active rule checks.');
  } catch (error) { showError(error.message); }
}
async function generateAdvice() {
  if (summaryPending || mutationPending || !metrics) return;
  summaryPending = true;
  const buttons = [$('advisorGenerate'), $('advisorRefresh')];
  const guidanceButtons = [...document.querySelectorAll('[data-guidance]')];
  buttons.forEach(button => {
    button.dataset.idleHtml = button.innerHTML;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  });
  buttons[0].textContent = 'Generating…';
  buttons[1].textContent = 'Refreshing…';
  guidanceButtons.forEach(button => { button.disabled = true; button.setAttribute('aria-busy', 'true'); });
  $('advisorText').textContent = 'Reviewing limits, active alerts and the current pick…';
  $('advisorSource').textContent = 'ANALYZING TROLLEY';
  clearError();
  try {
    const response = await api('/api/trolley/analyze', { method: 'POST', body: JSON.stringify({ state: currentState(), metrics, alerts, contextNote: state.contextNote }) });
    $('advisorText').textContent = response.recommendation;
    $('advisorSource').textContent = response.source === 'fallback' ? 'RULE-BASED RECOMMENDATION' : 'AI OPERATIONAL RECOMMENDATION';
    addJournal('Generated an operational recommendation');
  } catch (error) { showError(error.message); $('advisorSource').textContent = 'SUMMARY UNAVAILABLE'; $('advisorText').textContent = 'The recommendation could not be loaded. Check the alert banner and try again.'; }
  finally {
    summaryPending = false;
    buttons.forEach(button => { button.innerHTML = button.dataset.idleHtml; button.disabled = false; button.removeAttribute('aria-busy'); });
    guidanceButtons.forEach(button => { button.disabled = false; button.removeAttribute('aria-busy'); });
  }
}
function updateClock() { $('clockText').textContent = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()); $('sessionDate').textContent = new Intl.DateTimeFormat(undefined, { month: 'short', day: '2-digit' }).format(new Date()).toUpperCase(); }

document.querySelectorAll('.nav-link').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
document.querySelector('.brand').addEventListener('click', event => { event.preventDefault(); showView('command'); });
window.addEventListener('resize', () => {
  if (window.matchMedia('(max-width: 760px)').matches) {
    $('sidebar').classList.remove('collapsed');
    document.body.classList.remove('sidebar-collapsed');
  }
  closeDrawer();
});
$('sidebarToggle').addEventListener('click', () => {
  if (window.matchMedia('(max-width: 760px)').matches) {
  const open = $('sidebar').classList.toggle('open');
  $('drawerShade').classList.toggle('visible', open);
  $('sidebarToggle').setAttribute('aria-expanded', String(open));
  $('sidebarToggle').setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  } else {
    const collapsed = $('sidebar').classList.toggle('collapsed');
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    $('sidebarToggle').setAttribute('aria-expanded', String(!collapsed));
    $('sidebarToggle').setAttribute('aria-label', collapsed ? 'Expand navigation' : 'Collapse navigation');
  }
});
$('drawerShade').addEventListener('click', closeDrawer);
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeDrawer(); });
$('skuSelect').addEventListener('change', () => { $('manualSku').value = ''; renderProductPreview(); });
$('manualSku').addEventListener('input', renderProductPreview);
$('addButton').addEventListener('click', async () => {
  if (mutationPending) return;
  const sku = $('manualSku').value.trim() || $('skuSelect').value;
  const quantity = $('quantity').value === '' ? NaN : Number($('quantity').value);
  try {
    const result = await evaluate('add', { item: { sku, quantity } }, `Scanned ${quantity} × ${sku || 'empty SKU'}`);
    if (!result) return;
    $('manualSku').value = ''; $('quantity').value = '1'; renderProductPreview(); showToast('Item added and trolley recalculated.');
  } catch (error) { showError(error.message); }
});
$('quickScanButton').addEventListener('click', runQuickScan);
$('quickbarScan').addEventListener('click', runQuickScan);
$('unscannedButton').addEventListener('click', () => {
  if (unscannedDrop || mutationPending) return;
  unscannedDrop = true;
  $('refusalBanner').hidden = false;
  $('dispatchBlock').hidden = true;
  addJournal('Unscanned item refused');
  renderMetrics();
  showToast('Optical camera bar refused an unscanned item.');
});
$('resolveScanButton').addEventListener('click', async () => {
  if (mutationPending) return;
  const manual = $('manualSku').value.trim();
  const selected = $('skuSelect').value;
  const item = catalog.find(product => product.sku === manual) || catalog.find(product => product.sku === selected) || catalog[0];
  if (!item) { showError('Catalog is unavailable. Load a valid SKU before resolving the refusal.'); return; }
  const typedQuantity = Number($('quantity').value);
  const quantity = Number.isFinite(typedQuantity) && typedQuantity > 0 ? typedQuantity : 1;
  try {
    const result = await evaluate('add', { item: { sku: item.sku, quantity } }, `Clean camera scan verified ${quantity} × ${item.sku}`);
    if (!result) return;
    unscannedDrop = false;
    $('refusalBanner').hidden = true;
    $('manualSku').value = '';
    $('skuSelect').value = item.sku;
    $('quantity').value = '1';
    renderProductPreview(); renderAll();
    showToast('Refusal resolved. Item scanned and verified.');
  } catch (error) { showError(error.message); }
});
$('dispatchButton').addEventListener('click', async () => {
  if (mutationPending) return;
  addJournal('Dispatch check requested');
  try {
    const live = await evaluate('updateConfig', { config: { maxWeightKg: state.maxWeightKg, maxBudget: state.maxBudget, contextNote: state.contextNote } });
    if (!live) return;
    const reason = unscannedDrop ? 'Resolve the unscanned item refusal with a clean camera scan before dispatch.' : metrics.totalItems === 0 ? 'The trolley is empty. Add and verify items before dispatching this pick.' : metrics.status === 'LIMIT_EXCEEDED' ? 'The trolley exceeds its configured weight or budget limit. Rebalance the pick before dispatch.' : '';
    if (reason) {
      $('dispatchBlockReason').textContent = reason;
      $('dispatchBlock').hidden = false;
      $('dispatchBlock').scrollIntoView({ behavior: document.body.classList.contains('reduced-motion') ? 'instant' : 'smooth', block: 'center' });
      return;
    }
    $('manifestShift').textContent = $('shiftLabel').value || 'Active pick';
    $('manifestItems').textContent = `${number(metrics.totalItems, 2)} units`;
    $('manifestWeight').textContent = `${number(metrics.totalWeightKg, 3)} kg`;
    $('manifestCost').textContent = money(metrics.totalCost);
    $('manifestStatus').textContent = metrics.status;
    $('manifestDialog').showModal();
    addJournal('Pick dispatched · manifest ready');
  } catch (error) { showError(error.message); }
});
$('freshPickButton').addEventListener('click', async () => {
  if (mutationPending) return;
  try {
    const result = await evaluate('reset', {}, 'Started a fresh pick');
    if (result) { $('manifestDialog').close(); $('advisorText').textContent = 'Fresh pick started. Add items to generate a new operational recommendation.'; $('advisorSource').textContent = 'READY WHEN YOU ARE'; showToast('Fresh pick started.'); }
  } catch (error) { showError(error.message); }
});
$('dismissDispatchBlock').addEventListener('click', () => { $('dispatchBlock').hidden = true; });
$('resetButton').addEventListener('click', async () => {
  if (mutationPending) return;
  try {
    const result = await evaluate('reset', {}, 'Reset trolley to default limits');
    if (result) { $('advisorText').textContent = 'Trolley reset. Generate a new shift recommendation when items are added.'; $('advisorSource').textContent = 'READY WHEN YOU ARE'; showToast('Trolley reset to default limits.'); }
  } catch (error) { showError(error.message); }
});
$('settingsReset').addEventListener('click', async () => {
  if (mutationPending) return;
  try {
    const result = await evaluate('reset', {}, 'Reset trolley to default limits');
    if (result) { $('advisorText').textContent = 'Trolley reset. Generate a new shift recommendation when items are added.'; $('advisorSource').textContent = 'READY WHEN YOU ARE'; showToast('Trolley reset to default limits.'); }
  } catch (error) { showError(error.message); }
});
$('settingsForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (mutationPending) return;
  const config = { maxWeightKg: Number($('settingsWeight').value), maxBudget: Number($('settingsBudget').value), contextNote: $('settingsContext').value };
  try {
    const shiftLabel = $('settingsShift').value.trim();
    const result = await evaluate('updateConfig', { config, shiftLabel }, 'Updated trolley limits and shift context');
    if (result) { $('shiftLabel').value = shiftLabel; $('advisorContext').value = state.contextNote; renderItems(); renderJournal(); showToast('Limits and context applied.'); }
  } catch (error) { showError(error.message); }
});
$('shiftLabel').addEventListener('input', () => { $('settingsShift').value = $('shiftLabel').value; renderItems(); renderJournal(); });
$('settingsShift').addEventListener('input', () => { $('shiftLabel').value = $('settingsShift').value; renderItems(); renderJournal(); });
$('settingsContext').addEventListener('input', () => { state.contextNote = $('settingsContext').value; $('advisorContext').value = state.contextNote; });
$('advisorContext').addEventListener('input', () => { state.contextNote = $('advisorContext').value; $('settingsContext').value = state.contextNote; });
$('advisorGenerate').addEventListener('click', generateAdvice);
$('advisorRefresh').addEventListener('click', generateAdvice);
document.querySelectorAll('[data-guidance]').forEach(button => button.addEventListener('click', async () => {
  if (summaryPending || mutationPending) return;
  selectedGuidance = button.dataset.guidance;
  document.querySelectorAll('[data-guidance]').forEach(candidate => candidate.classList.toggle('selected', candidate === button));
  const prefix = `${selectedGuidance}. `;
  state.contextNote = `${prefix}${state.contextNote.replace(/^(Check hazmat & safety compliance|Optimize remaining weight capacity|Budget & cost review|Generate shift handover brief)\.\s*/i, '')}`.trim();
  $('advisorContext').value = state.contextNote;
  $('settingsContext').value = state.contextNote;
  showToast('Guidance focus added. Generating recommendation…');
  await generateAdvice();
}));
$('quickbarAlerts').addEventListener('click', () => {
  showView('command');
  requestAnimationFrame(() => $('activeAlerts').scrollIntoView({ behavior: document.body.classList.contains('reduced-motion') ? 'instant' : 'smooth', block: 'center' }));
});
$('catalogSearch').addEventListener('input', renderCatalog);
$('dismissError').addEventListener('click', clearError);
$('reducedMotion').addEventListener('change', event => document.body.classList.toggle('reduced-motion', event.target.checked));
document.querySelectorAll('.sop-item').forEach(details => details.addEventListener('toggle', () => {
  const indicator = details.querySelector('summary>i');
  indicator.textContent = details.open ? '−' : '＋';
  details.querySelector('summary').setAttribute('aria-expanded', String(details.open));
}));

async function start() {
  updateClock(); setInterval(updateClock, 30000);
  try {
    await loadCatalog();
    // A reset action carries no SKU data, so page startup cannot submit an empty SKU.
    await evaluate('reset', {}, 'Session ready');
    $('connection').innerHTML = '<i></i> API CONNECTED';
    document.querySelector('.sidebar-live b').textContent = 'API CONNECTED';
    document.querySelector('.sidebar-live small').textContent = 'Operations service online';
    $('connection').classList.add('connected');
  } catch (error) {
    $('connection').innerHTML = '<i></i> API OFFLINE';
    $('connection').classList.add('disconnected');
    document.querySelector('.sidebar-live b').textContent = 'API OFFLINE';
    document.querySelector('.sidebar-live small').textContent = 'Cannot reach operations service';
    showError(`Could not connect to the Smart-Trolley API: ${error.message}`);
    $('catalogCount').textContent = 'CATALOG UNAVAILABLE';
  }
}
start();

