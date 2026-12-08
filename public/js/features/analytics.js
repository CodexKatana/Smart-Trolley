import { CATEGORIES, CATEGORY_COLORS } from '../constants.js';
import { calculateBayLoad, categoryDonutSvg, categoryTotals, sparklinePath } from '../visualizers.js';
import { escapeHtml, formatCurrency, formatNumber } from '../utils.js';

function renderDeck(app) {
  const load = calculateBayLoad(app.state.items, app.catalog, app.state.maxWeightKg);
  const refs = {
    a: [document.getElementById('x10-bay-a-units'), document.getElementById('x10-bay-a-kg'), document.getElementById('x10-bay-a-pct'), document.getElementById('x10-bay-a-svg-units'), document.getElementById('x10-bay-a-svg-kg'), document.getElementById('x10-bay-a-fill')],
    b: [document.getElementById('x10-bay-b-units'), document.getElementById('x10-bay-b-kg'), document.getElementById('x10-bay-b-pct'), document.getElementById('x10-bay-b-svg-units'), document.getElementById('x10-bay-b-svg-kg'), document.getElementById('x10-bay-b-fill')],
    c: [document.getElementById('x10-bay-c-units'), document.getElementById('x10-bay-c-kg'), document.getElementById('x10-bay-c-pct'), document.getElementById('x10-bay-c-svg-units'), document.getElementById('x10-bay-c-svg-kg'), document.getElementById('x10-bay-c-fill')]
  };
  for (const [code, values] of Object.entries(refs)) renderBay(load.bays[code], load.capacityKg, values);
  renderBalance(load);
  renderSegregation(app);
}

function renderBay(bay, capacity, refs) {
  const percent = capacity ? bay.kg / capacity * 100 : bay.kg ? 100 : 0;
  const values = [`${formatNumber(bay.units)} units`, `${formatNumber(bay.kg, 3)} kg`, `${formatNumber(percent, 1)}%`, formatNumber(bay.units), `${formatNumber(bay.kg, 3)} kg`];
  refs.slice(0, 5).forEach((node, index) => { if (node) node.textContent = values[index]; });
  const fill = refs[5];
  if (fill) { fill.setAttribute('width', String(Math.round(Math.min(100, percent) * 1.05 * 10) / 10)); fill.classList.toggle('x10-fill-amber', percent > 85 && percent < 100); fill.classList.toggle('x10-fill-danger', percent >= 100); }
}

function renderBalance(load) {
  const text = load.totalKg ? `L ${formatNumber(load.leftPct, 1)}% · R ${formatNumber(load.rightPct, 1)}%` : 'L —% · R —%';
  const balance = document.getElementById('x10-balance-status');
  const marker = document.getElementById('x10-balance-marker');
  const badge = document.getElementById('x10-balance-badge');
  document.getElementById('x10-balance-values').textContent = text;
  document.getElementById('x12-load-balance-meter')?.setAttribute('aria-valuenow', String(Math.round(Math.max(0, Math.min(100, load.rightPct)))));
  document.getElementById('x12-load-balance-meter')?.setAttribute('aria-valuetext', load.totalKg ? `Right ${formatNumber(load.rightPct, 1)}%, left ${formatNumber(load.leftPct, 1)}%` : 'No trolley load');
  if (balance) { balance.classList.toggle('x10-no-load', !load.totalKg); balance.classList.toggle('x10-heavy', load.imbalanced); balance.textContent = !load.totalKg ? 'NO LOAD' : load.imbalanced ? (load.leftPct > load.rightPct ? 'LEFT HEAVY' : 'RIGHT HEAVY') : 'BALANCED'; }
  if (marker) { marker.style.left = load.totalKg ? `${Math.max(8, Math.min(92, load.rightPct))}%` : '50%'; marker.classList.toggle('x10-marker-amber', load.imbalanced); }
  if (badge) badge.hidden = !load.imbalanced;
}

function renderSegregation(app) {
  const categories = app.state.items.map(line => app.catalog.find(item => item.sku === line.sku)?.category).filter(Boolean);
  const hazmat = categories.includes('Chemical/Hazmat');
  const electrical = categories.includes('Electrical');
  const packaging = categories.includes('Packaging');
  const breached = app.alerts.some(alert => alert.code === 'INCOMPATIBLE_ITEMS') && hazmat;
  document.getElementById('x10-divider-ac')?.classList.toggle('x10-breach', breached && packaging);
  document.getElementById('x10-divider-cb')?.classList.toggle('x10-breach', breached && electrical);
  const badge = document.getElementById('x10-seg-badge');
  if (badge) { badge.classList.toggle('x10-status-danger', breached); badge.classList.toggle('x10-status-ok', !breached); badge.textContent = breached ? 'SEGREGATION BREACH' : 'SEGREGATION OK'; badge.hidden = !categories.length; }
}

function renderDonut(app) {
  const totals = categoryTotals(app.state.items, app.catalog);
  const metric = app.chartMetric;
  const total = Number(metric === 'weight' ? app.metrics.totalWeightKg : app.metrics.totalCost) || 0;
  const segments = document.getElementById('x10-donut-segments');
  const legend = document.getElementById('x10-donut-legend');
  document.getElementById('x10-donut-title').textContent = metric === 'weight' ? 'Category Weight & Spend' : 'Category Spend & Weight';
  document.getElementById('x10-donut-total').textContent = metric === 'weight' ? formatNumber(total, 3) : formatCurrency(total);
  document.getElementById('x10-donut-unit').textContent = metric === 'weight' ? 'kg' : 'USD';
  document.getElementById('x10-donut-empty').hidden = total > 0;
  document.getElementById('x10-donut-total').hidden = total <= 0;
  document.getElementById('x10-donut-unit').hidden = total <= 0;
  if (!segments || !legend) return;
  segments.innerHTML = categoryDonutSvg(totals, metric, total);
  legend.innerHTML = CATEGORIES.slice(1).map(category => donutLegend(category, totals[category][metric], total, metric, app.chartCategory)).join('');
  document.querySelectorAll('[data-x10-metric]').forEach(button => { const active = button.dataset.x10Metric === metric; button.classList.toggle('x10-active', active); button.setAttribute('aria-pressed', String(active)); });
}

function donutLegend(category, value, total, metric, selected) {
  const formatted = metric === 'weight' ? `${formatNumber(value, 3)} kg` : formatCurrency(value);
  const share = total ? formatNumber(value / total * 100, 1) : '0.0';
  return `<button type="button" class="x10-legend-row${selected === category ? ' x10-highlight' : ''}" data-x10-category="${escapeHtml(category)}" aria-label="${escapeHtml(category)}, ${formatted}, ${share}%"><i class="x10-legend-swatch" style="background:${CATEGORY_COLORS[category]}"></i><span class="x10-legend-name">${escapeHtml(category)}</span><span class="x10-legend-value">${formatted}</span><span class="x10-legend-share">${share}%</span></button>`;
}

function renderSpark(app) {
  const points = app.sparkPoints;
  document.getElementById('x10-spark-count').textContent = String(points.filter(point => point.event).length);
  document.getElementById('x10-spark-weight-current').textContent = `${formatNumber(app.metrics.weightUtilizationPct, 1)}%`;
  document.getElementById('x10-spark-budget-current').textContent = `${formatNumber(app.metrics.budgetUtilizationPct, 1)}%`;
  document.getElementById('x10-spark-weight-line')?.setAttribute('d', sparklinePath(points, 'weight'));
  document.getElementById('x10-spark-budget-line')?.setAttribute('d', sparklinePath(points, 'budget'));
  const group = document.getElementById('x10-spark-points');
  if (group) group.innerHTML = sparkDots(points);
}

function sparkDots(points) {
  const width = 282, left = 28, top = 28, bottom = 112, max = 110;
  return points.map((point, index) => {
    const x = points.length < 2 ? left + width / 2 : left + index / (points.length - 1) * width;
    const y = key => bottom - Math.max(0, Math.min(max, Number(point[key]) || 0)) / max * (bottom - top);
    const label = escapeHtml(`${point.action} · weight ${formatNumber(point.weight, 1)}% · budget ${formatNumber(point.budget, 1)}%`);
    return `<circle class="x10-spark-weight" cx="${x.toFixed(1)}" cy="${y('weight').toFixed(1)}" r="2.2"><title>${label}</title></circle><circle class="x10-spark-budget" cx="${x.toFixed(1)}" cy="${y('budget').toFixed(1)}" r="2.2"><title>${label}</title></circle>`;
  }).join('');
}

function recordPoint(app, action, sequence) {
  if (app.lastSparkSequence === sequence) return;
  app.lastSparkSequence = sequence;
  if (action === 'reset') app.sparkPoints = [{ weight: 0, budget: 0, action: 'Pick reset', event: false }];
  else if (['add', 'remove', 'quickScan', 'updateConfig'].includes(action)) app.sparkPoints.push({ weight: app.metrics.weightUtilizationPct, budget: app.metrics.budgetUtilizationPct, action, event: true });
  app.sparkPoints = app.sparkPoints.slice(-61);
}

function highlight(category) {
  document.querySelectorAll('#x10-donut-segments circle, #x10-donut-legend .x10-legend-row').forEach(node => node.classList.toggle('x10-highlight', Boolean(category) && node.dataset.x10Category === category));
}

/** Bind analytics visuals and their metric/category controls. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindAnalytics(app) {
  app.chartMetric = 'weight';
  app.chartCategory = '';
  app.sparkPoints = [];
  app.features.analytics = { refresh: (action, sequence) => { recordPoint(app, action, sequence); renderDeck(app); renderDonut(app); renderSpark(app); }, render: () => { if (app.metrics) { renderDeck(app); renderDonut(app); renderSpark(app); } } };
  const donut = document.getElementById('x10-donut');
  donut?.addEventListener('click', event => {
    const metric = event.target.closest('[data-x10-metric]');
    const category = event.target.closest('.x10-legend-row');
    if (metric) { app.chartMetric = metric.dataset.x10Metric === 'cost' ? 'cost' : 'weight'; renderDonut(app); }
    if (category) { app.chartCategory = app.chartCategory === category.dataset.x10Category ? '' : category.dataset.x10Category; highlight(app.chartCategory); }
  });
  donut?.addEventListener('pointerover', event => { const row = event.target.closest('.x10-legend-row'); if (row) highlight(row.dataset.x10Category); });
  donut?.addEventListener('pointerout', event => { if (event.target.closest('.x10-legend-row') && !event.currentTarget.contains(event.relatedTarget)) highlight(app.chartCategory); });
  donut?.addEventListener('focusin', event => { const row = event.target.closest('.x10-legend-row'); if (row) highlight(row.dataset.x10Category); });
  donut?.addEventListener('focusout', event => { if (event.target.closest('.x10-legend-row') && !event.currentTarget.contains(event.relatedTarget)) highlight(app.chartCategory); });
}
