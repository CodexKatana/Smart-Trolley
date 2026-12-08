import { renderProductPreview } from '../views/catalog.js';

const QUICK_SCAN_ITEMS = Object.freeze([{ sku: 'MTR-075', quantity: 1 }, { sku: 'CLN-ALK5', quantity: 2 }, { sku: 'BOX-4040', quantity: 4 }, { sku: 'PPE-NITR', quantity: 6 }]);

async function addOne(app, sku, source) {
  if (!sku || app.mutationPending || app.shiftRunning) return;
  try {
    const result = await app.evaluate('add', { item: { sku, quantity: 1 } }, `Added 1 × ${sku} ${source}`);
    if (!result) return;
    app.features.liveOps.sweep();
    app.features.beep.play();
    app.toast(`${sku} added to the trolley.`);
  } catch (error) { app.showError(error.message); }
}

async function quickScan(app) {
  if (app.mutationPending || app.shiftRunning) return;
  try {
    const result = await app.evaluate('quickScan', { items: QUICK_SCAN_ITEMS }, `Quick scan loaded ${QUICK_SCAN_ITEMS.length} demo SKUs`);
    if (!result) return;
    app.unscannedDrop = false;
    document.getElementById('refusalBanner').hidden = true;
    app.renderAll();
    app.features.liveOps.sweep();
    app.features.beep.play();
    app.toast('Quick Scan loaded. Review the active rule checks.');
  } catch (error) { app.showError(error.message); }
}

async function manualAdd(app) {
  if (app.mutationPending || app.shiftRunning) return;
  const sku = (document.getElementById('manualSku').value || '').trim() || document.getElementById('skuSelect').value;
  const raw = document.getElementById('quantity').value;
  const quantity = raw === '' ? NaN : Number(raw);
  try {
    const result = await app.evaluate('add', { item: { sku, quantity } }, `Scanned ${quantity} × ${sku || 'empty SKU'}`);
    if (!result) return;
    document.getElementById('manualSku').value = '';
    document.getElementById('quantity').value = '1';
    renderProductPreview(app);
    app.features.liveOps.sweep();
    app.features.beep.play();
    app.toast('Item added and trolley recalculated.');
  } catch (error) { app.showError(error.message); }
}

async function rowAction(app, button) {
  const line = app.state.items[Number(button.dataset.index)];
  if (!line || app.mutationPending || button.disabled) return;
  const action = button.dataset.itemAction;
  const quantity = action === 'remove' ? line.quantity : 1;
  const operation = action === 'increment' ? 'add' : 'remove';
  try {
    const result = await app.evaluate(operation, { item: { sku: line.sku, quantity } }, action === 'increment' ? `Added 1 × ${line.sku} by quantity control` : action === 'decrement' ? `Removed 1 × ${line.sku} by quantity control` : `Removed ${line.quantity} × ${line.sku}`);
    if (result) { app.features.liveOps.sweep(); app.features.beep.play(); app.toast(action === 'increment' ? 'Quantity increased.' : action === 'decrement' ? 'Quantity decreased.' : 'Item removed from trolley.'); }
  } catch (error) { app.showError(error.message); }
}

async function resolveDrop(app) {
  const manual = document.getElementById('manualSku').value.trim();
  const selected = document.getElementById('skuSelect').value;
  const product = app.catalog.find(item => item.sku === manual) || app.catalog.find(item => item.sku === selected) || app.catalog[0];
  if (!product) { app.showError('Catalog is unavailable. Load a valid SKU before resolving the refusal.'); return; }
  const typed = Number(document.getElementById('quantity').value || 1);
  const quantity = Number.isFinite(typed) && typed > 0 ? typed : 1;
  try {
    const result = await app.evaluate('add', { item: { sku: product.sku, quantity } }, `Clean camera scan verified ${quantity} × ${product.sku}`);
    if (!result) return;
    app.unscannedDrop = false;
    document.getElementById('refusalBanner').hidden = true;
    document.getElementById('manualSku').value = '';
    document.getElementById('skuSelect').value = product.sku;
    document.getElementById('quantity').value = '1';
    app.renderAll();
    app.features.liveOps.sweep();
    app.features.beep.play();
    app.toast('Refusal resolved. Item scanned and verified.');
  } catch (error) { app.showError(error.message); }
}

/** Bind scan, quick-scan, reset, catalog-add and trolley-line controls with delegation. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindScanning(app) {
  document.getElementById('addButton')?.addEventListener('click', () => void manualAdd(app));
  document.getElementById('quickScanButton')?.addEventListener('click', () => void quickScan(app));
  document.getElementById('quickbarScan')?.addEventListener('click', () => void quickScan(app));
  for (const input of [document.getElementById('manualSku'), document.getElementById('quantity')]) input?.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void manualAdd(app); } });
  document.getElementById('skuSelect')?.addEventListener('change', () => { document.getElementById('manualSku').value = ''; renderProductPreview(app); });
  document.getElementById('manualSku')?.addEventListener('input', () => renderProductPreview(app));
  document.getElementById('itemsBody')?.addEventListener('click', event => { const button = event.target.closest('[data-item-action]'); if (button) void rowAction(app, button); });
  document.getElementById('catalogGrid')?.addEventListener('click', event => { const button = event.target.closest('.catalog-add'); if (button) void addOne(app, button.dataset.sku, 'from catalog'); });
  document.getElementById('rapidShelfGrid')?.addEventListener('click', event => { const button = event.target.closest('.rapid-shelf-card'); if (button) void addOne(app, button.dataset.sku, 'from rapid shelf'); });
  document.getElementById('resolveScanButton')?.addEventListener('click', () => void resolveDrop(app));
  document.getElementById('unscannedButton')?.addEventListener('click', () => simulateDrop(app));
  for (const button of [document.getElementById('resetButton'), document.getElementById('settingsReset')]) button?.addEventListener('click', () => void app.resetTrolley());
}

function simulateDrop(app) {
  if (app.unscannedDrop || app.mutationPending || app.shiftRunning) return;
  app.unscannedDrop = true;
  document.getElementById('refusalBanner').hidden = false;
  document.getElementById('dispatchBlock').hidden = true;
  app.addJournal('Unscanned item refused');
  app.renderAll();
  app.features.beep.play('alert');
  app.toast('Optical camera bar refused an unscanned item.');
}
