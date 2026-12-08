import { code39Svg } from '../visualizers.js';
import { escapeHtml, formatCurrency, formatNumber, setText } from '../utils.js';
import { validateHistoryRecord } from '../storage.js';

let state = 'closed';
let pendingRecord = null;
let viewingRecord = null;
let clearTimer = null;

function createSnapshot(app) {
  const items = app.state.items.map(line => {
    const product = app.catalog.find(item => item.sku === line.sku);
    if (!product) return null;
    const quantity = Number(line.quantity) || 0;
    return { sku: product.sku, name: product.name, category: product.category, hazardClass: product.hazardClass, quantity, unitWeightKg: product.unitWeightKg, unitCost: product.unitCost, lineWeightKg: product.unitWeightKg * quantity, lineCost: product.unitCost * quantity };
  }).filter(Boolean);
  return { manifestId: nextManifestId(app), shiftLabel: app.shiftLabel || 'Active pick', createdAt: new Date().toISOString(), totalItems: Number(app.metrics?.totalItems) || 0, totalWeightKg: Number(app.metrics?.totalWeightKg) || 0, totalCost: Number(app.metrics?.totalCost) || 0, status: app.metrics?.status || 'WITHIN_LIMIT', items };
}

function nextManifestId(app) {
  const year = new Date().getFullYear();
  const highest = app.features.dispatch.records.reduce((max, record) => {
    const match = record.manifestId.match(/^ST-(\d{4})-(\d+)$/);
    return match && Number(match[1]) === year ? Math.max(max, Number(match[2])) : max;
  }, 0);
  return `ST-${year}-${String(highest + 1).padStart(3, '0')}`;
}

function normalizeSnapshot(app, snapshot) {
  return validateHistoryRecord(snapshot);
}

function renderHistory(app) {
  const section = document.getElementById('x10-history');
  const list = document.getElementById('x10-history-list');
  const records = app.features.dispatch.records;
  if (section) section.hidden = records.length === 0;
  setText(document.getElementById('x10-history-count'), records.length);
  document.getElementById('x10-history-storage').hidden = app.storage.isAvailable();
  if (!list) return;
  list.innerHTML = records.length ? records.map(record => {
    const date = new Date(record.createdAt);
    const time = Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString();
    return `<button class="x10-history-row" type="button" data-manifest-id="${escapeHtml(record.manifestId)}" aria-label="Open manifest ${escapeHtml(record.manifestId)}"><span class="x10-history-id">${escapeHtml(record.manifestId)}</span><span class="x10-history-shift">${escapeHtml(record.shiftLabel)}</span><span class="x10-history-time">${escapeHtml(time)}</span><span class="x10-history-numeric">${formatNumber(record.totalItems)} units</span><span class="x10-history-numeric">${formatNumber(record.totalWeightKg, 3)} kg</span><span class="x10-history-numeric">${formatCurrency(record.totalCost)}</span></button>`;
  }).join('') : '<p class="x10-empty">No dispatches recorded yet.</p>';
}

function renderTable(record) {
  if (!record.items.length) return '<tr><td colspan="9">No item lines were recorded.</td></tr>';
  return record.items.map(item => `<tr><td>${escapeHtml(item.sku)}</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.category)}</td><td>${escapeHtml(item.hazardClass)}</td><td>${formatNumber(item.quantity, 3)}</td><td>${formatNumber(item.unitWeightKg, 3)} kg</td><td>${formatNumber(item.lineWeightKg, 3)} kg</td><td>${formatCurrency(item.unitCost)}</td><td>${formatCurrency(item.lineCost)}</td></tr>`).join('');
}

function showManifest(record) {
  viewingRecord = record;
  setText(document.getElementById('x10-view-id'), record.manifestId);
  setText(document.getElementById('x10-view-title'), `Manifest ${record.manifestId}`);
  setText(document.getElementById('x10-view-shift'), record.shiftLabel);
  const date = new Date(record.createdAt);
  setText(document.getElementById('x10-view-time'), Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString());
  setText(document.getElementById('x10-view-total-items'), `${formatNumber(record.totalItems)} units`);
  setText(document.getElementById('x10-view-total-weight'), `${formatNumber(record.totalWeightKg, 3)} kg`);
  setText(document.getElementById('x10-view-total-cost'), formatCurrency(record.totalCost));
  document.getElementById('x10-view-barcode').innerHTML = code39Svg(record.manifestId);
  document.getElementById('x10-view-items').innerHTML = renderTable(record);
}

function openHistoryRecord(app, record, opener) {
  showManifest(record);
  app.dialogs.open(document.getElementById('x10-manifest-view'), opener, document.getElementById('x10-view-close-top'));
}

function recordDispatch(app, snapshot) {
  const records = app.storage.readHistory();
  const record = normalizeSnapshot(app, snapshot || createSnapshot(app));
  if (!record) return null;
  if (records.some(item => item.manifestId === record.manifestId)) record.manifestId = nextManifestId({ ...app, features: { ...app.features, dispatch: { records } } });
  app.features.dispatch.records = [record, ...records.filter(item => item.manifestId !== record.manifestId)].slice(0, 50);
  app.storage.writeHistory(app.features.dispatch.records);
  renderHistory(app);
  app.addJournal(`Dispatch recorded · ${record.manifestId}`);
  return record;
}

function blockDispatch(app, reason) {
  setText(document.getElementById('dispatchBlockReason'), reason);
  document.getElementById('dispatchBlock').hidden = false;
  document.getElementById('dispatchBlock').scrollIntoView({ behavior: app.reducedMotion ? 'auto' : 'smooth', block: 'center' });
}

function dispatchReason(app) {
  if (app.unscannedDrop) return 'Resolve the unscanned item refusal with a clean camera scan before dispatch.';
  if (app.metrics?.totalItems === 0) return 'The trolley is empty. Add and verify items before dispatching this pick.';
  if (app.metrics?.status === 'LIMIT_EXCEEDED') return 'The trolley exceeds its configured weight or budget limit. Rebalance the pick before dispatch.';
  return '';
}

function fillSummary(app) {
  setText(document.getElementById('manifestShift'), app.shiftLabel || 'Active pick');
  setText(document.getElementById('manifestItems'), `${formatNumber(app.metrics.totalItems)} units`);
  setText(document.getElementById('manifestWeight'), `${formatNumber(app.metrics.totalWeightKg, 3)} kg`);
  setText(document.getElementById('manifestCost'), formatCurrency(app.metrics.totalCost));
  setText(document.getElementById('manifestStatus'), app.metrics.status);
}

function renderDispatchExtras(record, statusLabel) {
  setText(document.getElementById('x10-dispatch-id'), record.manifestId);
  document.getElementById('x10-dispatch-barcode').innerHTML = code39Svg(record.manifestId);
  const note = statusLabel === 'PRE-DISPATCH' ? 'PRE-DISPATCH · Snapshot captured when the dispatch preview opened.' : `DISPATCHED · ${record.createdAt.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')}`;
  setText(document.getElementById('x10-dispatch-print-note'), note);
  document.getElementById('x10-dispatch-extras').hidden = false;
}

async function openDispatch(app) {
  if (app.mutationPending || app.shiftRunning) return;
  try {
    const live = await app.evaluate('updateConfig', { config: app.currentConfig() }, 'Dispatch check requested');
    if (!live) return;
    const reason = dispatchReason(app);
    if (reason) { blockDispatch(app, reason); return; }
    pendingRecord = createSnapshot(app);
    fillSummary(app);
    renderDispatchExtras(pendingRecord, 'PRE-DISPATCH');
    state = 'preview';
    setText(document.getElementById('manifestEyebrow'), 'DISPATCH CONTROL · VERIFY LIVE STATE');
    setText(document.getElementById('manifestTitle'), 'Confirm dispatch');
    setText(document.getElementById('manifestSubtitle'), 'Review the captured pick snapshot, then confirm dispatch to save its manifest.');
    document.getElementById('cancelDispatchButton').hidden = false;
    document.getElementById('confirmDispatchButton').hidden = false;
    document.getElementById('freshPickButton').hidden = true;
    document.getElementById('dispatchBlock').hidden = true;
    app.dialogs.open(document.getElementById('manifestDialog'), document.getElementById('dispatchButton'), document.querySelector('#manifestDialog .modal-close'));
    app.addJournal('Dispatch manifest preview opened');
  } catch (error) { app.showError(error.message); }
}

async function confirmDispatch(app) {
  if (app.mutationPending || app.shiftRunning || state !== 'preview') return;
  const button = document.getElementById('confirmDispatchButton');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Dispatching…';
  try {
    const live = await app.evaluate('updateConfig', { config: app.currentConfig() });
    if (!live) return;
    const reason = dispatchReason(app);
    if (reason) { app.dialogs.close(document.getElementById('manifestDialog')); blockDispatch(app, reason); return; }
    const record = recordDispatch(app, pendingRecord || createSnapshot(app));
    if (!record) throw new Error('The dispatch manifest snapshot could not be saved.');
    renderDispatchExtras(record, 'DISPATCHED');
    state = 'dispatched';
    setText(document.getElementById('manifestEyebrow'), 'DISPATCH CONTROL · MANIFEST READY');
    setText(document.getElementById('manifestTitle'), 'Pick Dispatched — Manifest Ready');
    setText(document.getElementById('manifestSubtitle'), 'The live trolley state was verified. Save or review this manifest, then start a fresh pick when ready.');
    document.getElementById('cancelDispatchButton').hidden = true;
    document.getElementById('confirmDispatchButton').hidden = true;
    document.getElementById('freshPickButton').hidden = false;
    app.addJournal('Pick dispatched · manifest ready');
    app.toast('Pick dispatched. Manifest ready.');
  } catch (error) { app.showError(error.message); }
  finally { button.disabled = false; button.removeAttribute('aria-busy'); if (state === 'preview') button.innerHTML = 'Confirm dispatch <span>↗</span>'; }
}

function printManifest(record, statusLabel) {
  const date = new Date(record.createdAt);
  const time = Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
  const rows = renderTable(record);
  const root = document.getElementById('x10-print-root');
  root.innerHTML = `<article class="x10-print-sheet"><h1>Smart-Trolley · Industries Dispatch Manifest</h1><div class="x10-print-meta"><div>MANIFEST ID<b>${escapeHtml(record.manifestId)}</b></div><div>STATUS<b>${escapeHtml(statusLabel || record.status)}</b></div><div>SHIFT / TROLLEY LABEL<b>${escapeHtml(record.shiftLabel)}</b></div><div>DISPATCH TIME<b>${escapeHtml(time)}</b></div></div><div class="x10-print-compliance">Live evaluation status: ${escapeHtml(record.status)} · Manifest details are from the verified trolley state.</div><div class="x10-print-manifest-id">${escapeHtml(record.manifestId)}</div><div class="x10-print-barcode">${code39Svg(record.manifestId)}</div><table><thead><tr><th>SKU</th><th>ITEM</th><th>CATEGORY</th><th>HAZARD</th><th>QTY</th><th>UNIT WT</th><th>LINE WT</th><th>UNIT COST</th><th>LINE COST</th></tr></thead><tbody>${rows}</tbody></table><div class="x10-print-totals"><span>ITEMS ${formatNumber(record.totalItems)} units</span><span>WEIGHT ${formatNumber(record.totalWeightKg, 3)} kg</span><span>COST ${formatCurrency(record.totalCost)}</span></div><div class="x10-print-signoff"><b>COMPLIANCE &amp; HANDOVER</b><p>Confirm load security, approved segregation, route and receiving location before movement.</p><div class="x10-signature-row"><div class="x10-signature-cell"><span>PICKER</span></div><div class="x10-signature-cell"><span>SAFETY SUPERVISOR</span></div><div class="x10-signature-cell"><span>DISPATCH LEAD</span></div></div></div></article>`;
  root.hidden = false;
  requestAnimationFrame(() => window.print());
}

function printCurrent(app) {
  if (state === 'dispatched') {
    const id = document.getElementById('x10-dispatch-id').textContent;
    const record = app.features.dispatch.records.find(item => item.manifestId === id);
    if (record) printManifest(record, 'DISPATCHED');
    return;
  }
  const preview = { ...(pendingRecord || createSnapshot(app)), manifestId: `PRE-${(pendingRecord || createSnapshot(app)).manifestId}`, status: 'PRE-DISPATCH' };
  printManifest(preview, 'PRE-DISPATCH');
}

function clearHistory(app, button) {
  if (button.dataset.clearState === 'confirm') {
    app.clearTimeout(clearTimer);
    app.features.dispatch.records = [];
    app.storage.writeHistory([]);
    renderHistory(app);
    button.dataset.clearState = '';
    button.textContent = 'Clear History';
    app.toast('Dispatch history cleared.');
    return;
  }
  button.dataset.clearState = 'confirm';
  button.textContent = 'Confirm clear?';
  app.clearTimeout(clearTimer);
  clearTimer = app.setTimeout(() => { button.dataset.clearState = ''; button.textContent = 'Clear History'; }, 3200);
}

async function freshPick(app) {
  if (app.mutationPending) return;
  try {
    const result = await app.evaluate('reset', {}, 'Started a fresh pick');
    if (!result) return;
    app.storage.writePreferences(app.preferences());
    app.dialogs.close(document.getElementById('manifestDialog'));
    document.getElementById('x10-dispatch-extras').hidden = true;
    setText(document.getElementById('advisorText'), 'Fresh pick started. Add items to generate a new operational recommendation.');
    setText(document.getElementById('advisorSource'), 'READY WHEN YOU ARE');
    state = 'closed';
    app.toast('Fresh pick started.');
  } catch (error) { app.showError(error.message); }
}

/** Bind live dispatch verification, history, manifest viewer and print actions. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindDispatch(app) {
  app.features.dispatch = { records: app.storage.readHistory(), history: () => app.features.dispatch.records, snapshot: () => createSnapshot(app), print: record => printManifest(record, record.status) };
  renderHistory(app);
  document.getElementById('dispatchButton')?.addEventListener('click', () => void openDispatch(app));
  document.getElementById('confirmDispatchButton')?.addEventListener('click', () => void confirmDispatch(app));
  document.getElementById('freshPickButton')?.addEventListener('click', () => void freshPick(app));
  document.getElementById('dismissDispatchBlock')?.addEventListener('click', () => { document.getElementById('dispatchBlock').hidden = true; });
  document.getElementById('manifestDialog')?.addEventListener('close', () => { if (state === 'preview') app.addJournal('Dispatch confirmation cancelled'); state = 'closed'; pendingRecord = null; });
  document.getElementById('x10-history')?.addEventListener('click', event => {
    const clear = event.target.closest('#x10-history-clear');
    if (clear) { clearHistory(app, clear); return; }
    const row = event.target.closest('[data-manifest-id]');
    const record = app.features.dispatch.records.find(item => item.manifestId === row?.dataset.manifestId);
    if (record) openHistoryRecord(app, record, row);
  });
  const viewer = document.getElementById('x10-manifest-view');
  viewer?.addEventListener('click', event => { if (event.target.closest('#x10-view-close, #x10-view-close-top') || event.target === viewer) app.dialogs.close(viewer); });
  document.getElementById('x10-view-print')?.addEventListener('click', () => { if (viewingRecord) printManifest(viewingRecord, viewingRecord.status); });
  document.getElementById('x10-print-dispatch')?.addEventListener('click', () => printCurrent(app));
  window.addEventListener('afterprint', () => { document.getElementById('x10-print-root').hidden = true; });
  app.features.dispatch.printCurrent = () => printCurrent(app);
}
