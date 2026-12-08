import { createBeep } from '../utils.js';

function setRunButton(running) {
  const button = document.getElementById('runLiveShiftButton');
  if (!button) return;
  button.textContent = running ? 'Stop Live Shift ⏹' : 'Run Live Shift ▶';
  button.setAttribute('aria-pressed', String(running));
  button.classList.toggle('stop-live-shift', running);
}

function sweep(app) {
  const bar = document.getElementById('opticalBar');
  if (!bar) return;
  bar.classList.remove('scanning');
  void bar.offsetWidth;
  bar.classList.add('scanning');
  app.clearTimeout(app.features.liveOps.laserTimer);
  app.features.liveOps.laserTimer = app.setTimeout(() => bar.classList.remove('scanning'), 950);
}

function stop(app, message) {
  if (!app.shiftRunning) return;
  app.shiftToken += 1;
  app.clearTimeout(app.features.liveOps.shiftTimer);
  app.features.liveOps.shiftTimer = null;
  app.shiftRunning = false;
  setRunButton(false);
  app.renderAll();
  app.refreshMutationState?.();
  if (message) app.toast(message);
}

async function run(app) {
  if (app.shiftRunning) { stop(app, 'Live Shift stopped.'); return; }
  if (app.mutationPending || app.catalog.length < 3) { app.showError('Live Shift is unavailable until the catalog and trolley service are ready.'); return; }
  const skus = ['MTR-075', 'BRG-6205', 'CLN-ALK5'];
  const products = skus.map(sku => app.catalog.find(item => item.sku === sku));
  if (products.some(product => !product)) { app.showError('Live Shift could not find its demo SKUs in the catalog.'); return; }
  app.shiftRunning = true;
  const token = ++app.shiftToken;
  setRunButton(true);
  app.renderAll();
  app.addJournal('Live Shift simulation started');
  await scanNext(app, products, 0, token);
}

async function scanNext(app, products, index, token) {
  if (!app.shiftRunning || token !== app.shiftToken) return;
  try {
    const product = products[index];
    const result = await app.evaluate('add', { item: { sku: product.sku, quantity: 1 } }, `Live Shift scan · ${product.sku}`);
    if (!result || token !== app.shiftToken) return;
    sweep(app);
    app.features.beep.play();
    if (index + 1 === products.length) { stop(app, 'Live Shift sequence complete. Review the hazmat rule check.'); app.addJournal('Live Shift simulation completed'); return; }
    app.features.liveOps.shiftTimer = app.setTimeout(() => void scanNext(app, products, index + 1, token), 1200);
  } catch (error) { app.showError(error.message); stop(app, 'Live Shift stopped after an API error.'); }
}

function toggleBeep(app, event) {
  const enabled = !app.features.beep.isEnabled();
  app.features.beep.setEnabled(enabled);
  event.currentTarget.setAttribute('aria-pressed', String(enabled));
  event.currentTarget.classList.toggle('beep-on', enabled);
  event.currentTarget.classList.toggle('beep-off', !enabled);
  event.currentTarget.innerHTML = enabled ? 'Beep: ON <span>♫</span>' : 'Beep: OFF <span>♪</span>';
  app.storage.writePreferences(app.preferences());
  if (enabled) app.features.beep.play();
}

/** Bind Live Shift, optical sweep and beep controls. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindLiveOps(app) {
  app.features.liveOps = { sweep: () => sweep(app), stop: message => stop(app, message), shiftTimer: null, laserTimer: null };
  app.features.beep = createBeep();
  document.getElementById('runLiveShiftButton')?.addEventListener('click', () => void run(app));
  document.getElementById('beepToggleButton')?.addEventListener('click', event => toggleBeep(app, event));
  app.setTimeout(() => { const button = document.getElementById('beepToggleButton'); if (button) { const enabled = app.features.beep.isEnabled(); button.setAttribute('aria-pressed', String(enabled)); button.classList.toggle('beep-on', enabled); button.classList.toggle('beep-off', !enabled); } }, 0);
}
