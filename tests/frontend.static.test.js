process.env.NODE_ENV = 'test';
const { describe, it } = require('node:test');

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public', 'styles.css'), 'utf8');
const frontendFiles = [];
function collectFrontend(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) collectFrontend(filename);
    else if (entry.name.endsWith('.js')) frontendFiles.push(filename);
  }
}
collectFrontend(path.join(root, 'public', 'js'));
const app = frontendFiles.map(filename => fs.readFileSync(filename, 'utf8')).join('\n');
const api = fs.readFileSync(path.join(root, 'public', 'js', 'api.js'), 'utf8');
const security = fs.readFileSync(path.join(root, 'src', 'middleware', 'security.js'), 'utf8');

function attributes(tag) {
  const output = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    output[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return output;
}

function removePrintBlocks(source) {
  let output = source;
  let offset = 0;
  while (true) {
    const start = output.toLowerCase().indexOf('@media print', offset);
    if (start < 0) return output;
    const open = output.indexOf('{', start);
    if (open < 0) throw new Error('Unclosed @media print block.');
    let depth = 0, close = -1;
    for (let index = open; index < output.length; index += 1) {
      if (output[index] === '{') depth += 1;
      else if (output[index] === '}' && --depth === 0) { close = index + 1; break; }
    }
    if (close < 0) throw new Error('Unclosed @media print block.');
    output = output.slice(0, start) + output.slice(close);
    offset = start;
  }
}

describe('Smart-Trolley frontend static audits', () => {
  it('keeps every literal getElementById selector present in the HTML', () => {
    const ids = [...html.matchAll(/\bid\s*=\s*(["'])(.*?)\1/g)].map(match => match[2]);
    const used = [...app.matchAll(/getElementById\(\s*(["'])(.*?)\1\s*\)/g)].map(match => match[2]);
    const available = new Set(ids);
    const missing = [...new Set(used.filter(id => !available.has(id)))];
    assert.deepEqual(missing, []);
  });

  it('has no duplicate HTML id attributes', () => {
    const ids = [...html.matchAll(/\bid\s*=\s*(["'])(.*?)\1/g)].map(match => match[2]);
    const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
    assert.deepEqual(duplicates, []);
  });

  it('resolves every aria-controls, aria-labelledby, and aria-describedby target', () => {
    const ids = new Set([...html.matchAll(/\bid\s*=\s*(["'])(.*?)\1/g)].map(match => match[2]));
    const missing = [];
    for (const match of html.matchAll(/\baria-(?:controls|labelledby|describedby)\s*=\s*(["'])(.*?)\1/g)) {
      for (const id of match[2].trim().split(/\s+/)) if (id && !ids.has(id)) missing.push(id);
    }
    assert.deepEqual([...new Set(missing)], []);
  });

  it('uses the v14 cache bust and preserves the protected camera-bar block once', () => {
    assert.match(html, /href="\/styles\.css\?v=14"/);
    assert.match(html, /src="js\/main\.js\?v=14"/);
    assert.equal((html.match(/<!-- ST_CAM_FIX_START -->/g) || []).length, 1);
    assert.equal((html.match(/<!-- ST_CAM_FIX_END -->/g) || []).length, 1);
  });

  it('has no white glare outside print styles', () => {
    const stylesheet = removePrintBlocks(css);
    const inlineStyles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(match => match[1]).join('\n');
    const inlineAttributes = [...html.matchAll(/\bstyle\s*=\s*(["'])(.*?)\1/gi)].map(match => match[2]).join('\n');
    const svgPaint = [...html.matchAll(/\b(?:fill|stroke)\s*=\s*(["'])(.*?)\1/gi)].map(match => match[2]).join('\n');
    const scriptStyleLiterals = [...app.matchAll(/\.style\.[\w-]+\s*=\s*(["'])(.*?)\1/g)].map(match => match[2]).join('\n');
    const candidates = `${stylesheet}\n${inlineStyles}\n${inlineAttributes}\n${svgPaint}\n${scriptStyleLiterals}`;
    assert.doesNotMatch(candidates, /#fff(?:fff)?\b|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(?:,\s*1(?:\.0*)?\s*)?\)|\bwhite\b(?!-)/i);
    let depth = 0;
    for (const char of css) { if (char === '{') depth += 1; else if (char === '}') depth -= 1; assert.ok(depth >= 0, 'CSS has an unmatched closing brace'); }
    assert.equal(depth, 0, 'CSS has unmatched opening braces');
  });

  it('provides the required skip link, language, viewport, and one main landmark', () => {
    assert.match(html, /<html\b[^>]*\blang="en"/i);
    assert.match(html, /<meta\b[^>]*name="viewport"[^>]*content="(?![^"]*(?:user-scalable\s*=\s*no|maximum-scale))[^\"]+"/i);
    const body = html.slice(html.indexOf('<body'));
    const firstFocusable = body.match(/<(a|button|input|select|textarea)\b[^>]*>/i)?.[0] || '';
    assert.match(firstFocusable, /^<a\b[^>]*class="[^"]*skip-link/i);
    assert.match(firstFocusable, /href="#main-content"/);
    assert.equal((html.match(/<main\b/gi) || []).length, 1);
    assert.match(html, /<main\b[^>]*id="main-content"[^>]*tabindex="-1"/i);
    assert.match(html, /<noscript>\s*<p class="x12-noscript">/i);
    assert.match(html, /<aside\b[^>]*aria-label="Primary Workspace Navigation"/i);
    assert.match(html, /<header\b/i);
    assert.match(html, /<nav\b[^>]*aria-label=/i);
    assert.match(html, /id="x12-live-alert"[^>]*role="alert"[^>]*aria-live="assertive"/i);
    assert.match(html, /id="x12-live-status"[^>]*role="status"[^>]*aria-live="polite"/i);
    assert.equal((html.match(/<h1\b/gi) || []).length, 1);
    for (const dialog of html.matchAll(/<(?:dialog|section|aside)\b[^>]*role="dialog"[^>]*>/gi)) {
      assert.match(dialog[0], /aria-labelledby=|aria-label=/i, 'Dialog has an accessible name');
    }
    for (const image of html.matchAll(/<img\b[^>]*>/gi)) assert.match(image[0], /\balt=/i);
  });

  it('labels every input, select, and textarea and gives every static button a name', () => {
    const controls = [...html.matchAll(/<(input|select|textarea)\b[^>]*>/gi)];
    for (const match of controls) {
      const tag = match[0], attrs = attributes(tag), id = attrs.id;
      const explicitlyNamed = Boolean(attrs['aria-label'] || attrs['aria-labelledby']);
      const labelFor = id && new RegExp(`<label\\b[^>]*\\bfor=["']${id.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}["']`, 'i').test(html);
      const wrapped = id && new RegExp(`<label\\b[^>]*>[\\s\\S]*?<${match[1]}\\b[^>]*\\bid=["']${id}["'][^>]*>[\\s\\S]*?<\\/label>`, 'i').test(html);
      assert.ok(explicitlyNamed || labelFor || wrapped, `Unlabelled ${match[1]} control: ${id || tag}`);
    }
    const buttons = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/gi)];
    for (const match of buttons) {
      const attrs = attributes(match[0].slice(0, match[0].indexOf('>') + 1));
      const text = match[0].replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|#39);/g, 'x').trim();
      assert.ok(attrs['aria-label'] || attrs['aria-labelledby'] || text, `Button has no accessible name: ${match[0].slice(0, 100)}`);
    }
    const levels = [...html.matchAll(/<h([1-6])\b/gi)].map(match => Number(match[1]));
    for (let index = 1; index < levels.length; index += 1) assert.ok(levels[index] <= levels[index - 1] + 1, `Skipped heading level at h${levels[index]}`);
    assert.doesNotMatch(html, /\btabindex\s*=\s*["'](?:[1-9]\d*)["']/i);
  });

  it('keeps the camera UI compatible with the served CSP and forbids inline handlers', () => {
    const csp = security.match(/Content-Security-Policy['"],\s*"([^"]+)"/i)?.[1] || '';
    const scriptPolicy = csp.match(/script-src\s+([^;]+)/i)?.[1] || "'self'";
    const stylePolicy = csp.match(/style-src\s+([^;]+)/i)?.[1] || "'self'";
    const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
    const inlineStyles = [...html.matchAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi)];
    const inlineStyleAttributes = [...html.matchAll(/\bstyle\s*=\s*(["']).*?\1/gi)];
    if (!scriptPolicy.includes("'unsafe-inline'")) { assert.equal(inlineScripts.length, 0); assert.doesNotMatch(html, /\bon[a-z]+\s*=/i); }
    if (!stylePolicy.includes("'unsafe-inline'")) { assert.equal(inlineStyles.length, 0); assert.equal(inlineStyleAttributes.length, 0); }
    assert.doesNotMatch(html, /\bon[a-z]+\s*=/i);
    assert.doesNotMatch(html, /href\s*=\s*(["'])\s*javascript:/i);
  });

  it('uses the marked escapeHtml helper for all five HTML-sensitive characters and nullable values', () => {
    const start = app.indexOf('// X12_ESCAPE_START'), end = app.indexOf('// X12_ESCAPE_END');
    assert.ok(start >= 0 && end > start, 'escapeHtml markers are present and ordered');
    const source = app.slice(start + '// X12_ESCAPE_START'.length, end).replace('export function escapeHtml', 'function escapeHtml');
    const context = {};
    vm.runInNewContext(`${source}\nthis.escapeHtml = escapeHtml;`, context);
    const escapeHtml = context.escapeHtml;
    assert.equal(escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(42), '42');
    assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  });

  it('uses relative API paths and avoids inline JavaScript, browser dialogs, or external assets', () => {
    assert.match(api, /requestApi\('\/api\/catalog'/);
    assert.match(api, /requestApi\('\/api\/trolley\/evaluate'/);
    assert.match(api, /requestApi\('\/api\/trolley\/analyze'/);
    assert.doesNotMatch(app, /https?:\/\/localhost(?::\d+)?/i);
    assert.doesNotMatch(app, /\b(?:alert|confirm|prompt)\s*\(/);
    assert.doesNotMatch(app, /\beval\s*\(|\bnew\s+Function\s*\(/);
    assert.doesNotMatch(html, /\b(?:src|href)\s*=\s*["']https?:\/\//i);
  });
});
