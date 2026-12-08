import { escapeHtml, formatCurrency, formatNumber, setText } from '../utils.js';

/** Render API-owned KPI values and status. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderMetrics(app) {
  if (!app.metrics) return;
  const metrics = app.metrics;
  document.getElementById('totalItems').innerHTML = `${formatNumber(metrics.totalItems)}<small>units</small>`;
  setText(document.getElementById('skuCount'), `${app.state.items.length} ${app.state.items.length === 1 ? 'SKU' : 'SKUs'} in trolley`);
  setText(document.getElementById('weightValue'), formatNumber(metrics.totalWeightKg, 3));
  setText(document.getElementById('weightMax'), formatNumber(app.state.maxWeightKg, 3));
  setText(document.getElementById('weightPct'), `${formatNumber(metrics.weightUtilizationPct, 1)}%`);
  setText(document.getElementById('weightRemaining'), `${formatNumber(metrics.remainingWeightKg, 3)} kg`);
  setText(document.getElementById('costValue'), formatCurrency(metrics.totalCost));
  setText(document.getElementById('budgetMax'), formatCurrency(app.state.maxBudget));
  setText(document.getElementById('budgetPct'), `${formatNumber(metrics.budgetUtilizationPct, 1)}%`);
  setText(document.getElementById('budgetRemaining'), formatCurrency(metrics.remainingBudget));
  renderProgress(document.getElementById('weightProgress'), document.getElementById('weightProgressTrack'), metrics.weightUtilizationPct);
  renderProgress(document.getElementById('budgetProgress'), document.getElementById('budgetProgressTrack'), metrics.budgetUtilizationPct);
  renderStatus(metrics.status);
  renderAlertCounts(app);
}

function renderProgress(bar, track, percent) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  if (bar) { bar.style.width = `${value}%`; bar.className = percent > 100 ? 'danger' : percent >= 80 ? 'warn' : ''; }
  if (track) { track.setAttribute('aria-valuenow', String(Math.round(value))); track.setAttribute('aria-valuetext', `${formatNumber(Math.max(0, percent), 1)}% utilized`); }
}

function renderStatus(status) {
  const badge = document.getElementById('statusBadge');
  const labels = { WITHIN_LIMIT: 'Within configured operating limits.', NEAR_LIMIT: 'Approaching a configured operating limit.', LIMIT_EXCEEDED: 'One or more configured limits exceeded.' };
  if (badge) { badge.textContent = status; badge.className = `status-badge ${status === 'WITHIN_LIMIT' ? 'status-within' : status === 'NEAR_LIMIT' ? 'status-near' : 'status-exceeded'}`; }
  setText(document.getElementById('statusCaption'), labels[status] || 'Status returned by the trolley service.');
}

function renderAlertCounts(app) {
  const count = app.alerts.length + (app.unscannedDrop ? 1 : 0);
  setText(document.getElementById('alertCount'), app.alerts.length);
  setText(document.getElementById('quickbarAlertCount'), count);
  document.getElementById('quickbar')?.classList.toggle('has-alerts', count > 0);
  document.getElementById('quickbarAlerts')?.classList.toggle('has-alerts', count > 0);
  const critical = app.alerts.filter(alert => alert.code === 'INCOMPATIBLE_ITEMS' || alert.severity === 'error').map(alert => alert.code);
  if (app.metrics.status === 'LIMIT_EXCEEDED' && !critical.includes('LIMIT_EXCEEDED')) critical.push('LIMIT_EXCEEDED');
  if (app.unscannedDrop) critical.push('UNSCANNED_DROP');
  const signature = [...new Set(critical)].sort().join('|');
  if (signature !== app.lastCriticalSignature) setText(document.getElementById('x12-live-alert'), signature ? `Critical pick checks: ${signature.replaceAll('|', ', ')}.` : 'Critical pick checks cleared.');
  app.lastCriticalSignature = signature;
}

/** Render active alerts and the camera-bar state. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderAlerts(app) {
  const list = document.getElementById('alertsList');
  const alerts = app.alerts;
  setText(document.getElementById('alertSummary'), alerts.length ? `${alerts.length} rule ${alerts.length === 1 ? 'check needs' : 'checks need'} attention.` : 'Rules are checked on every update.');
  if (list) list.innerHTML = alerts.length ? alerts.map(alert => `<div class="alert-item ${alert.severity === 'error' ? 'error' : 'warning'}"><span>${alert.severity === 'error' ? '!' : '△'}</span><span>${escapeHtml(alert.message)}</span></div>`).join('') : '<div class="empty-alert">✓ &nbsp; No active alerts. The pick is clear.</div>';
  renderOptical(app);
}

function renderOptical(app) {
  if (!app.metrics) return;
  const hazmat = app.alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS');
  const refused = app.unscannedDrop || app.metrics.status === 'LIMIT_EXCEEDED' || hazmat;
  const near = !refused && (app.metrics.status === 'NEAR_LIMIT' || app.alerts.length > 0);
  const mode = refused ? 'alert' : near ? 'near' : 'ready';
  const bar = document.getElementById('opticalBar');
  if (bar) { bar.dataset.opticalState = mode; bar.dataset.stCamMode = mode === 'near' ? 'warn' : mode; }
  setText(document.getElementById('opticalLabel'), refused ? 'ALERT / REFUSED' : near ? 'NEAR LIMIT' : 'READY / VERIFIED');
  setText(document.getElementById('opticalSignal'), refused ? 'HOLD' : near ? 'CAUTION' : 'LIVE');
  const detail = app.unscannedDrop ? 'Unscanned drop detected · dispatch hold active' : hazmat ? 'Hazmat compatibility alert · verify segregation' : app.metrics.status === 'LIMIT_EXCEEDED' ? 'Configured trolley limit exceeded · resolve before dispatch' : near ? 'Capacity approaching operating threshold' : 'Scan station clear · all picked items accounted for';
  setText(document.getElementById('opticalDetail'), detail);
}

/** Render the active trolley lines from API state and trusted catalog entries. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderItems(app) {
  const body = document.getElementById('itemsBody');
  const lines = app.state.items;
  setText(document.getElementById('lineCount'), `${lines.length} ${lines.length === 1 ? 'LINE' : 'LINES'}`);
  setText(document.getElementById('tableSubtitle'), `${app.shiftLabel || 'Active trolley'} · ${lines.length ? 'live pick list' : 'Your active pick list.'}`);
  if (!body) return;
  if (!lines.length) { body.innerHTML = '<tr><td colspan="5" class="empty-row">Nothing on the trolley yet. Add your first item above.</td></tr>'; setText(document.getElementById('tableTotal'), '—'); return; }
  body.innerHTML = lines.map((line, index) => itemRow(app, line, index)).filter(Boolean).join('');
  const metrics = app.metrics;
  setText(document.getElementById('tableTotal'), metrics ? `${formatNumber(metrics.totalItems)} units · ${formatNumber(metrics.totalWeightKg, 3)} kg · ${formatCurrency(metrics.totalCost)}` : '—');
}

function itemRow(app, line, index) {
  const product = app.catalog.find(item => item.sku === line.sku);
  if (!product) return '';
  const disabled = app.mutationPending || app.shiftRunning;
  const hazard = product.category === 'Chemical/Hazmat' ? 'hazard-chip' : 'category-chip';
  return `<tr><td><div class="item-info"><span class="item-avatar">${escapeHtml(product.sku.slice(0, 2))}</span><div><div class="item-name" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</div><div class="item-meta">${escapeHtml(product.sku)} · <span class="category-chip">${escapeHtml(product.category)}</span> <span class="hazard-chip">${escapeHtml(product.hazardClass)}</span></div></div></div></td><td class="qty-cell"><span class="quantity-value">${formatNumber(line.quantity, 3)}</span><span class="quantity-stepper" aria-label="Quantity controls for ${escapeHtml(product.name)}"><button class="mutation" data-item-action="decrement" data-index="${index}" type="button" aria-label="Decrease ${escapeHtml(product.name)} quantity" ${disabled || line.quantity < 2 ? 'disabled' : ''}>−</button><button class="mutation" data-item-action="increment" data-index="${index}" type="button" aria-label="Increase ${escapeHtml(product.name)} quantity" ${disabled ? 'disabled' : ''}>＋</button></span></td><td class="weight-cell">${formatNumber(product.unitWeightKg * line.quantity, 3)} kg</td><td class="cost-cell">${formatCurrency(product.unitCost * line.quantity)}</td><td><button class="remove-button mutation" data-item-action="remove" data-index="${index}" type="button" aria-label="Remove ${escapeHtml(product.name)}" ${disabled ? 'disabled' : ''}>×</button></td></tr>`;
}

/** Render one-click scan shelf cards. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderShelf(app) {
  const host = document.getElementById('rapidShelfGrid');
  if (!host) return;
  host.innerHTML = app.catalog.map(item => `<button class="rapid-shelf-card mutation" data-sku="${escapeHtml(item.sku)}" type="button" aria-label="Quick scan ${escapeHtml(item.sku)} ${escapeHtml(item.name)}" ${app.mutationPending || app.shiftRunning ? 'disabled' : ''}><span class="shelf-sku">${escapeHtml(item.sku)}</span><span class="shelf-name">${escapeHtml(item.name)}</span><span class="shelf-meta">${formatNumber(item.unitWeightKg, 3)} kg · ${formatCurrency(item.unitCost)} · <span class="shelf-hazard">${escapeHtml(item.hazardClass)}</span></span></button>`).join('');
}

/** Render the Command Center view. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderCommand(app) {
  renderMetrics(app);
  renderAlerts(app);
  renderItems(app);
  renderShelf(app);
}
