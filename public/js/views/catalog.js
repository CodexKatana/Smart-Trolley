import { CATEGORIES } from '../constants.js';
import { escapeHtml, formatCurrency, formatNumber } from '../utils.js';

/** Populate the SKU input and category filter from the API catalog. @param {object[]} catalog Trusted catalog. @returns {void} Nothing. */
export function populateCatalog(catalog) {
  const select = document.getElementById('skuSelect');
  const filters = document.getElementById('categoryFilters');
  if (select) select.innerHTML = '<option value="">Choose a product…</option>' + catalog.map(item => `<option value="${escapeHtml(item.sku)}">${escapeHtml(item.sku)} — ${escapeHtml(item.name)} · ${escapeHtml(item.category)} · ${formatNumber(item.unitWeightKg, 3)} kg · ${formatCurrency(item.unitCost)} · ${escapeHtml(item.hazardClass)}</option>`).join('');
  if (filters) filters.innerHTML = CATEGORIES.map(category => `<button type="button" class="filter-pill${category === 'All' ? ' active' : ''}" data-category="${escapeHtml(category)}" aria-pressed="${category === 'All'}">${escapeHtml(category)}</button>`).join('');
  document.getElementById('catalogCount').textContent = `${catalog.length} SKUs SYNCED`;
  document.getElementById('catalogHeadingCount').textContent = `${catalog.length} PRODUCTS`;
}

/** Render catalog cards using current search and category state. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderCatalog(app) {
  const grid = document.getElementById('catalogGrid');
  if (!grid) return;
  const query = (document.getElementById('catalogSearch')?.value || '').trim().toLowerCase();
  const matches = app.catalog.filter(item => (app.activeFilter === 'All' || item.category === app.activeFilter) && `${item.sku} ${item.name} ${item.category} ${item.hazardClass}`.toLowerCase().includes(query));
  grid.innerHTML = matches.length ? matches.map(item => card(item, app.mutationPending)).join('') : '<div class="panel no-results">No products match those filters.</div>';
  document.querySelectorAll('.filter-pill').forEach(pill => {
    const active = pill.dataset.category === app.activeFilter;
    pill.classList.toggle('active', active);
    pill.setAttribute('aria-pressed', String(active));
  });
}

function card(item, pending) {
  return `<article class="panel catalog-card"><div class="catalog-card-top"><span class="category-chip">${escapeHtml(item.category)}</span><span class="sku-code">${escapeHtml(item.sku)}</span></div><h2>${escapeHtml(item.name)}</h2><div class="catalog-specs"><span><small>UNIT WEIGHT</small><b>${formatNumber(item.unitWeightKg, 3)} kg</b></span><span><small>UNIT COST</small><b>${formatCurrency(item.unitCost)}</b></span><span><small>HAZARD CLASS</small><b class="hazard-chip">${escapeHtml(item.hazardClass)}</b></span></div><button class="button primary catalog-add mutation" data-sku="${escapeHtml(item.sku)}" type="button" ${pending ? 'disabled aria-busy="true"' : ''}>＋ Add 1 to Trolley</button></article>`;
}

/** Render the selected SKU preview in the scan form. @param {object} app Shared app context. @returns {void} Nothing. */
export function renderProductPreview(app) {
  const preview = document.getElementById('selectedProduct');
  if (!preview) return;
  const sku = (document.getElementById('manualSku')?.value || '').trim() || document.getElementById('skuSelect')?.value || '';
  const product = app.catalog.find(item => item.sku === sku);
  preview.innerHTML = product ? `<span class="preview-name">${escapeHtml(product.name)} · ${escapeHtml(product.category)}</span><span class="preview-stats">${formatNumber(product.unitWeightKg, 3)} kg · ${formatCurrency(product.unitCost)} · ${escapeHtml(product.hazardClass)}</span>` : 'Select a SKU to see its details.';
}
