import { PALETTE_ACTIONS } from '../constants.js';
import { escapeHtml, formatCurrency, formatNumber } from '../utils.js';

let items = [];
let activeIndex = 0;
let resetUntil = 0;
let resetTimer = null;

function sourceItems(app) {
  const products = app.catalog.map(product => ({ group: 'SKU Catalog', label: `${product.sku} · ${product.name}`, kind: 'sku', sku: product.sku, description: `${product.category} · ${product.hazardClass}`, meta: `${formatNumber(product.unitWeightKg, 3)} kg · ${formatCurrency(product.unitCost)}`, keywords: `${product.sku} ${product.name} ${product.category} ${product.hazardClass}` }));
  return [...PALETTE_ACTIONS, ...products];
}

function filterItems(app) {
  const query = document.getElementById('x11-palette-search').value.trim().toLowerCase();
  const terms = query.split(/\s+/).filter(Boolean);
  items = sourceItems(app).filter(item => terms.every(term => `${item.label} ${item.description} ${item.keywords || ''} ${item.view || ''}`.toLowerCase().includes(term)));
  activeIndex = Math.max(0, Math.min(activeIndex, items.length - 1));
}

function rowMarkup(item, index) {
  const selected = index === activeIndex;
  const expiredReset = item.action === 'reset-trolley' && Date.now() < resetUntil;
  const label = expiredReset ? 'Confirm Reset Trolley' : item.label;
  const description = expiredReset ? 'Run the trolley reset now; this confirmation expires in four seconds.' : item.description;
  const key = item.group === 'Navigation' ? item.label.slice(0, 2) : item.group === 'SKU Catalog' ? 'SKU' : '↵';
  return `<button id="palette-option-${index}" class="x11-palette-option" type="button" role="option" aria-selected="${selected}" aria-posinset="${index + 1}" aria-setsize="${items.length}" data-result-index="${index}"><span class="x11-palette-key">${escapeHtml(key)}</span><span class="x11-palette-copy"><b>${escapeHtml(label)}</b><small>${escapeHtml(description || '')}</small></span><span class="x11-palette-meta">${escapeHtml(item.meta || item.view || '')}</span></button>`;
}

function renderPalette(app) {
  filterItems(app);
  const host = document.getElementById('x11-palette-list');
  const empty = document.getElementById('x11-palette-empty');
  if (!host) return;
  const groups = ['Navigation', 'Operations Actions', 'Visual Effects', 'SKU Catalog'];
  host.innerHTML = groups.map(group => {
    const rows = items.map((item, index) => ({ item, index })).filter(row => row.item.group === group);
    return rows.length ? `<section><h3 class="x11-palette-group">${escapeHtml(group)}</h3>${rows.map(row => rowMarkup(row.item, row.index)).join('')}</section>` : '';
  }).join('');
  if (empty) empty.hidden = items.length > 0;
  updateActiveDescendant();
}

function updateActiveDescendant() {
  const search = document.getElementById('x11-palette-search');
  const option = document.querySelector(`#x11-palette-list [data-result-index="${activeIndex}"]`);
  if (option) search?.setAttribute('aria-activedescendant', option.id); else search?.removeAttribute('aria-activedescendant');
}

function setActive(index) {
  if (!items.length) return;
  activeIndex = Math.max(0, Math.min(items.length - 1, index));
  document.querySelectorAll('#x11-palette-list [role="option"]').forEach(option => option.setAttribute('aria-selected', String(Number(option.dataset.resultIndex) === activeIndex)));
  const active = document.querySelector(`#x11-palette-list [data-result-index="${activeIndex}"]`);
  active?.scrollIntoView({ block: 'nearest', behavior: document.body.classList.contains('reduced-motion') ? 'auto' : 'smooth' });
  updateActiveDescendant();
}

function openPalette(app, opener = document.activeElement) {
  const palette = document.getElementById('x11-command-palette');
  if (!palette || app.paletteOpen) return;
  app.features.shifts.close();
  app.paletteOpen = true;
  activeIndex = 0;
  const search = document.getElementById('x11-palette-search');
  search.value = '';
  renderPalette(app);
  app.dialogs.open(palette, opener, search, () => { app.paletteOpen = false; });
}

function closePalette(app, restoreFocus = true) {
  const palette = document.getElementById('x11-command-palette');
  if (palette && app.paletteOpen) app.dialogs.close(palette, restoreFocus);
}

function resetAction(app) {
  if (Date.now() >= resetUntil) {
    resetUntil = Date.now() + 4000;
    app.toast('Select Reset Trolley again within 4 seconds to confirm.');
    renderPalette(app);
    app.clearTimeout(resetTimer);
    resetTimer = app.setTimeout(() => { resetUntil = 0; if (app.paletteOpen) renderPalette(app); }, 4000);
    return false;
  }
  app.clearTimeout(resetTimer);
  resetUntil = 0;
  return true;
}

function runAction(app, item) {
  if (app.mutationPending || app.summaryPending) return;
  if (item.kind === 'fx-toggle') { closePalette(app, false); app.setTimeout(() => app.features.fx?.toggle(item.effect), 0); return; }
  if (item.action === 'reset-trolley' && !resetAction(app)) return;
  closePalette(app, false);
  const actions = {
    'run-live-shift': () => document.getElementById('runLiveShiftButton')?.click(),
    'quick-scan': () => document.getElementById('quickScanButton')?.click(),
    'unscanned-drop': () => document.getElementById('unscannedButton')?.click(),
    'toggle-live-cam': () => app.features.camera.toggle(),
    'dispatch-pick': () => document.getElementById('dispatchButton')?.click(),
    'guided-tour': () => app.features.tour.start(document.getElementById('x11-command-trigger')),
    'export-csv': () => app.features.exports.exportAudit(document.getElementById('x11-export-audit')),
    'pick-slip': () => document.getElementById('pickSlipButton')?.click(),
    'reset-trolley': () => app.resetTrolley()
  };
  app.setTimeout(() => actions[item.action]?.(), 0);
}

function chooseItem(app, item) {
  if (!item) return;
  if (item.kind === 'navigation') { closePalette(app, false); app.showView(item.view); return; }
  if (item.kind === 'sku') {
    closePalette(app, false);
    app.setTimeout(() => void app.evaluate('add', { item: { sku: item.sku, quantity: 1 } }, `Rapid shelf scan · ${item.sku} from command palette`).then(result => { if (result) { app.features.liveOps.sweep(); app.features.beep.play(); app.toast(`${item.sku} scanned onto the trolley.`); } }).catch(error => app.showError(error.message)), 0);
    return;
  }
  runAction(app, item);
}

function paletteKeys(app, event) {
  if (event.key === 'ArrowDown') { event.preventDefault(); setActive(activeIndex + 1); }
  if (event.key === 'ArrowUp') { event.preventDefault(); setActive(activeIndex - 1); }
  if (event.key === 'Home') { event.preventDefault(); setActive(0); }
  if (event.key === 'End') { event.preventDefault(); setActive(items.length - 1); }
  if (event.key === 'Enter') { event.preventDefault(); chooseItem(app, items[activeIndex]); }
}

/** Bind Ctrl/Command+K and the accessible command palette. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindCommandPalette(app) {
  app.paletteOpen = false;
  app.features.palette = { open: opener => openPalette(app, opener), close: () => closePalette(app) };
  document.getElementById('x11-command-trigger')?.addEventListener('click', event => openPalette(app, event.currentTarget));
  document.getElementById('x11-palette-close')?.addEventListener('click', () => closePalette(app));
  document.getElementById('x11-palette-search')?.addEventListener('input', () => { activeIndex = 0; renderPalette(app); });
  document.getElementById('x11-palette-search')?.addEventListener('keydown', event => paletteKeys(app, event));
  document.getElementById('x11-palette-list')?.addEventListener('click', event => { const button = event.target.closest('[data-result-index]'); if (button) chooseItem(app, items[Number(button.dataset.resultIndex)]); });
  document.getElementById('x11-palette-list')?.addEventListener('pointerover', event => { const button = event.target.closest('[data-result-index]'); if (button) setActive(Number(button.dataset.resultIndex)); });
  document.getElementById('x11-command-palette')?.addEventListener('cancel', event => { event.preventDefault(); closePalette(app); });
  document.getElementById('x11-command-palette')?.addEventListener('click', event => { if (event.target === event.currentTarget) closePalette(app); });
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    if (app.paletteOpen) closePalette(app); else openPalette(app);
  }, true);
}
