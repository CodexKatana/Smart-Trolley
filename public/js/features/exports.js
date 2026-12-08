import { buildCsv, formatCurrency, formatNumber } from '../utils.js';

const CSV_HEADER = Object.freeze(['RecordType', 'Timestamp', 'ShiftLabel', 'ManifestID', 'EventOrAction', 'ItemCount', 'TotalWeightKg', 'TotalCostUSD', 'Status', 'Details']);

function itemDetails(items) { return items.map(item => `${item.sku} x${item.quantity}`); }

function auditRows(app) {
  const stamp = new Date().toISOString();
  const details = itemDetails(app.state.items);
  details.push(`Max Weight: ${formatNumber(app.state.maxWeightKg, 3)} kg`, `Max Budget: ${formatCurrency(app.state.maxBudget)}`);
  const count = app.alerts.length + (app.unscannedDrop ? 1 : 0);
  const status = count ? `ALERT (${count})` : 'COMPLIANT';
  const rows = [[ 'CURRENT_SNAPSHOT', stamp, app.shiftLabel || 'Active pick', '', 'SNAPSHOT', app.metrics.totalItems, Number(app.metrics.totalWeightKg).toFixed(3), Number(app.metrics.totalCost).toFixed(2), status, details.join('; ') ]];
  for (const entry of app.journalLog.slice().sort((a, b) => Date.parse(a.timestampIso) - Date.parse(b.timestampIso))) rows.push(['SCAN_JOURNAL', entry.timestampIso, app.shiftLabel, '', entry.action, entry.itemCount ?? '', entry.totalWeightKg ?? '', entry.totalCostUSD ?? '', entry.level, entry.details]);
  for (const record of app.features.dispatch.history().slice().reverse()) rows.push(['DISPATCH_HISTORY', record.createdAt, record.shiftLabel, record.manifestId, 'DISPATCH', record.totalItems, Number(record.totalWeightKg).toFixed(3), Number(record.totalCost).toFixed(2), 'DISPATCHED', itemDetails(record.items).join('; ')]);
  return rows;
}

function download(content, type, name) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileStamp(date) {
  const two = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}`;
}

async function exportAudit(app, button) {
  if (app.exportPending || !app.metrics) { if (!app.metrics) app.showError('Trolley metrics are not ready yet. Try exporting after the API connects.'); return; }
  app.exportPending = true;
  if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
  try {
    const rows = auditRows(app);
    download(`\uFEFF${buildCsv([CSV_HEADER, ...rows])}`, 'text/csv;charset=utf-8', `smart-trolley-audit-${fileStamp(new Date())}.csv`);
    app.addJournal(`Audit CSV exported (${rows.length} rows)`);
    app.toast('Audit CSV downloaded.');
  } catch (error) { app.showError(`Could not create the audit CSV: ${error.message}`); }
  finally { app.exportPending = false; if (button) { button.disabled = false; button.removeAttribute('aria-busy'); } }
}

async function pickSlip(app) {
  if (app.mutationPending || app.shiftRunning || !app.metrics) return;
  try {
    const result = await app.evaluate('updateConfig', { config: { maxWeightKg: app.state.maxWeightKg, maxBudget: app.state.maxBudget, contextNote: app.state.contextNote } }, 'Generated pick slip');
    if (!result) return;
    const stamp = new Date();
    const lines = ['SMART-TROLLEY · INDUSTRIES PICK SLIP', `Shift / trolley: ${app.shiftLabel || 'Active pick'}`, `Generated: ${stamp.toLocaleString()}`, `Total items: ${formatNumber(app.metrics.totalItems)} units`, `Total weight: ${formatNumber(app.metrics.totalWeightKg, 3)} kg / ${formatNumber(app.state.maxWeightKg, 3)} kg`, `Total cost: ${formatCurrency(app.metrics.totalCost)} / ${formatCurrency(app.state.maxBudget)}`, `Status: ${app.metrics.status}`, `Alerts: ${app.alerts.length ? app.alerts.map(alert => alert.message).join(' | ') : 'None'}`, '', 'ITEMS'];
    for (const line of app.state.items) lines.push(`${line.sku} | ${line.quantity} unit(s)`);
    download(`${lines.join('\n')}\n`, 'text/plain;charset=utf-8', `smart-trolley-pick-slip-${stamp.toISOString().slice(0, 10)}.txt`);
    app.toast('Pick Slip downloaded.');
  } catch (error) { app.showError(error.message); }
}

/** Bind downloadable pick-slip and audit CSV actions. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindExports(app) {
  app.features.exports = { exportAudit: button => exportAudit(app, button) };
  document.getElementById('pickSlipButton')?.addEventListener('click', () => void pickSlip(app));
  for (const button of document.querySelectorAll('[data-x11-export], #x11-export-audit')) button.addEventListener('click', event => void exportAudit(app, event.currentTarget));
}
