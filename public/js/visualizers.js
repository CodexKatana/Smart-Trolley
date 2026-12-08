import { BAY_BY_CATEGORY, CATEGORY_COLORS, CATEGORIES } from './constants.js';
import { escapeHtml } from './utils.js';

/** Code 39 symbol patterns, each with nine alternating narrow/wide elements. */
export const CODE39_PATTERNS = Object.freeze({
  '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn','4':'nnnwwnnnw','5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw','8':'wnnwnnwnn','9':'nnwwnnwnn',
  A:'wnnnnwnnw',B:'nnwnnwnnw',C:'wnwnnwnnn',D:'nnnnwwnnw',E:'wnnnwwnnn',F:'nnwnwwnnn',G:'nnnnnwwnw',H:'wnnnnwwnn',I:'nnwnnwwnn',J:'nnnnwwwnn',
  K:'wnnnnnnww',L:'nnwnnnnww',M:'wnwnnnnwn',N:'nnnnwnnww',O:'wnnnwnnwn',P:'nnwnwnnwn',Q:'nnnnnnwww',R:'wnnnnnwwn',S:'nnwnnnwwn',T:'nnnnwnwwn',
  U:'wwnnnnnnw',V:'nwwnnnnnw',W:'wwwnnnnnn',X:'nwnnwnnnw',Y:'wwnwnnnnn',Z:'nwwnwnnnn','-':'nwnnnnwnw','.':'wwnnnwnnn',' ':'nwwnnnwnn','*':'nwnnwnwnn',
  '$':'nwnwnwnnn','/':'nwnwnnnwn','+':'nwnnnwnwn','%':'nnnwnwnwn'
});

/** Normalize input and return the Code 39 start, data and stop symbols. @param {unknown} value Barcode text. @returns {string[]} Encoded symbols. */
export function encodeCode39(value) {
  const text = String(value ?? '').toUpperCase();
  const supported = [...text].filter(character => Object.hasOwn(CODE39_PATTERNS, character) && character !== '*').join('') || 'EMPTY';
  return [`*`, ...supported, `*`];
}

/** Render an accessible Code 39 SVG string. @param {unknown} value Barcode text. @returns {string} SVG markup. */
export function code39Svg(value) {
  const symbols = encodeCode39(value);
  const narrow = 2, wide = 6, height = 64, quiet = 20, gap = 2;
  const width = quiet * 2 + symbols.length * 30 + Math.max(0, symbols.length - 1) * gap;
  let x = quiet;
  let bars = '';
  for (let symbol = 0; symbol < symbols.length; symbol += 1) {
    const pattern = CODE39_PATTERNS[symbols[symbol]];
    for (let index = 0; index < pattern.length; index += 1) {
      const barWidth = pattern[index] === 'w' ? wide : narrow;
      if (index % 2 === 0) bars += `<rect x="${x}" y="0" width="${barWidth}" height="${height}"></rect>`;
      x += barWidth;
    }
    if (symbol < symbols.length - 1) x += gap;
  }
  const label = [...symbols.slice(1, -1)].join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="88" viewBox="0 0 ${width} 88" role="img" aria-label="Code 39 barcode ${escapeHtml(label)}"><g fill="currentColor">${bars}</g><text x="${width / 2}" y="81" fill="currentColor" text-anchor="middle" font-family="monospace" font-size="11">${escapeHtml(label)}</text></svg>`;
}

/** Calculate three-bay load and center balance from catalog lines. @param {object[]} items Trolley lines. @param {object[]} catalog Trusted catalog. @param {number} maxWeightKg Trolley limit. @returns {object} Bay weights, percentages and balance. */
export function calculateBayLoad(items, catalog, maxWeightKg) {
  const bays = { a: { units: 0, kg: 0 }, b: { units: 0, kg: 0 }, c: { units: 0, kg: 0 } };
  for (const line of items || []) {
    const product = catalog.find(entry => entry.sku === line.sku);
    const bay = product && BAY_BY_CATEGORY[product.category];
    if (!bay) continue;
    bays[bay].units += Number(line.quantity) || 0;
    bays[bay].kg += (Number(product.unitWeightKg) || 0) * (Number(line.quantity) || 0);
  }
  const capacityKg = (Number(maxWeightKg) || 0) / 3;
  const values = Object.values(bays).map(bay => bay.kg);
  const totalKg = values.reduce((sum, weight) => sum + weight, 0);
  const leftKg = bays.a.kg + bays.c.kg / 2;
  const rightKg = bays.b.kg + bays.c.kg / 2;
  const leftPct = totalKg ? leftKg / totalKg * 100 : 50;
  const rightPct = totalKg ? rightKg / totalKg * 100 : 50;
  return { bays, capacityKg, totalKg, leftPct, rightPct, overloaded: Object.values(bays).some(bay => bay.kg > capacityKg), imbalanced: totalKg > 10 && Math.max(leftPct, rightPct) > 65 };
}

/** Build category totals used by the donut view. @param {object[]} items Trolley lines. @param {object[]} catalog Trusted catalog. @returns {object} Category sums. */
export function categoryTotals(items, catalog) {
  const totals = Object.fromEntries(CATEGORIES.slice(1).map(category => [category, { weight: 0, cost: 0 }]));
  for (const line of items || []) {
    const product = catalog.find(entry => entry.sku === line.sku);
    if (!product || !totals[product.category]) continue;
    const quantity = Number(line.quantity) || 0;
    totals[product.category].weight += product.unitWeightKg * quantity;
    totals[product.category].cost += product.unitCost * quantity;
  }
  return totals;
}

/** Render a category donut segment list as SVG circles. @param {object} totals Category totals. @param {string} metric weight or cost. @param {number} total Overall amount. @returns {string} Circle SVG markup. */
export function categoryDonutSvg(totals, metric, total) {
  let consumed = 0;
  return CATEGORIES.slice(1).map(category => {
    const share = total > 0 ? totals[category][metric] / total * 100 : 0;
    if (!share) return '';
    const segment = Math.max(0, Math.min(100 - consumed, share));
    const circle = `<circle cx="21" cy="21" r="15.9155" pathLength="100" stroke="${CATEGORY_COLORS[category]}" stroke-dasharray="${segment} ${100 - segment}" stroke-dashoffset="${-consumed}" data-x10-category="${escapeHtml(category)}"></circle>`;
    consumed += segment;
    return circle;
  }).join('');
}

/** Create an SVG path for utilization points. @param {object[]} points Series points. @param {string} key Metric property. @returns {string} SVG path data. */
export function sparklinePath(points, key) {
  const width = 282, left = 28, top = 28, bottom = 112, maxValue = 110;
  return points.map((point, index) => {
    const x = points.length < 2 ? left + width / 2 : left + index / (points.length - 1) * width;
    const value = Math.max(0, Math.min(maxValue, Number(point[key]) || 0));
    const y = bottom - value / maxValue * (bottom - top);
    return `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(' ');
}
