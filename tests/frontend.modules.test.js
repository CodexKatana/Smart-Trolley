process.env.NODE_ENV = 'test';
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

describe('Smart-Trolley frontend ES modules', () => {
  it('Code 39 encoder adds start and stop symbols', async () => {
    const { encodeCode39 } = await import('../public/js/visualizers.js');
    assert.deepEqual(encodeCode39('MTR-075')[0], '*');
    assert.equal(encodeCode39('MTR-075').at(-1), '*');
  });

  it('each Code 39 symbol pattern has nine elements and exactly three wide bars', async () => {
    const { CODE39_PATTERNS } = await import('../public/js/visualizers.js');
    for (const pattern of Object.values(CODE39_PATTERNS)) {
      assert.equal(pattern.length, 9);
      assert.equal([...pattern].filter(element => element === 'w').length, 3);
    }
  });

  it('handles unsupported barcode input with a safe fallback value', async () => {
    const { encodeCode39 } = await import('../public/js/visualizers.js');
    assert.deepEqual(encodeCode39('☠'), ['*', 'E', 'M', 'P', 'T', 'Y', '*']);
  });

  it('neutralizes string formulas and quotes CSV delimiter characters', async () => {
    const { buildCsv } = await import('../public/js/utils.js');
    assert.equal(buildCsv([['a,b', 'a"b', 'line\nnext', '=SUM(A1)', '-2', -2]]), '"a,b","a""b","line\nnext",\'=SUM(A1),\'-2,-2');
  });

  it('quotes CR/LF and protects tab and carriage-return formula prefixes', async () => {
    const { csvEscape } = await import('../public/js/utils.js');
    assert.equal(csvEscape('a\rb'), '"a\rb"');
    assert.equal(csvEscape('\tformula'), "'\tformula");
    assert.equal(csvEscape('\rformula'), "\"'\rformula\"");
  });

  it('escapes all five HTML-sensitive characters and nullable values', async () => {
    const { escapeHtml } = await import('../public/js/utils.js');
    assert.equal(escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(42), '42');
  });

  it('returns a balanced empty trolley bay model', async () => {
    const { calculateBayLoad } = await import('../public/js/visualizers.js');
    const result = calculateBayLoad([], [], 90);
    assert.equal(result.totalKg, 0);
    assert.equal(result.leftPct, 50);
    assert.equal(result.rightPct, 50);
    assert.equal(result.overloaded, false);
  });

  it('flags a bay that exceeds its one-third capacity', async () => {
    const { calculateBayLoad } = await import('../public/js/visualizers.js');
    const catalog = [{ sku: 'MTR-075', category: 'Electrical', unitWeightKg: 12.4 }];
    const result = calculateBayLoad([{ sku: 'MTR-075', quantity: 3 }], catalog, 30);
    assert.equal(result.bays.b.kg, 37.2);
    assert.equal(result.overloaded, true);
  });

  it('returns the established A, B and C shift limits', async () => {
    const { getShiftLimits } = await import('../public/js/utils.js');
    assert.deepEqual(['A', 'B', 'C'].map(id => getShiftLimits(id).maxWeightKg), [100, 150, 60]);
    assert.deepEqual(['A', 'B', 'C'].map(id => getShiftLimits(id).maxBudget), [1000, 1800, 750]);
  });

  it('drops corrupt history JSON without throwing', async () => {
    const { createStorage } = await import('../public/js/storage.js');
    const storage = { getItem: () => '{invalid', setItem: () => {} };
    const client = createStorage(storage);
    assert.deepEqual(client.readHistory(), []);
    assert.equal(client.isAvailable(), false);
  });

  it('handles storage methods that throw and reports storage unavailable', async () => {
    const { createStorage } = await import('../public/js/storage.js');
    const storage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    const client = createStorage(storage);
    assert.deepEqual(client.readPreferences(), {});
    assert.equal(client.writePreferences({}), false);
    assert.equal(client.writeHistory([]), false);
    assert.equal(client.isAvailable(), false);
  });

  it('normalizes saved dispatch history while dropping invalid records', async () => {
    const { createStorage } = await import('../public/js/storage.js');
    const data = new Map([['smartTrolley.dispatchHistory.v1', JSON.stringify([{ manifestId: 'ST-2026-001', items: [] }, { manifestId: '' }])]]);
    const client = createStorage({ getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value) });
    assert.equal(client.readHistory().length, 1);
    assert.equal(client.readHistory()[0].manifestId, 'ST-2026-001');
  });

  it('imports all frontend modules without accessing browser APIs at import time', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const root = path.resolve(__dirname, '../public/js');
    const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(file) : entry.name.endsWith('.js') ? [file] : [];
    });
    for (const file of walk(root)) await import(require('node:url').pathToFileURL(file).href);
  });
});
