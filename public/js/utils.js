import { SHIFT_PRESETS } from './constants.js';

/** Escape text for safe HTML text and attribute contexts. @param {unknown} value Input value. @returns {string} Escaped text. */
// X12_ESCAPE_START
export function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}
// X12_ESCAPE_END

/** Format a USD amount consistently to two decimal places. @param {number} value Amount. @returns {string} Formatted currency. */
export function formatCurrency(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0);
}

/** Format a numeric value with stable locale grouping. @param {number} value Number. @param {number} digits Maximum fraction digits. @returns {string} Formatted number. */
export function formatNumber(value, digits = 2) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(Number(value) || 0);
}

/** Format kilograms for visible metrics. @param {number} value Weight. @param {number} digits Fraction digits. @returns {string} Formatted weight. */
export function formatWeight(value, digits = 3) {
  return `${formatNumber(value, digits)} kg`;
}

/** Escape one CSV cell and neutralize formulas only for string cells. @param {unknown} value Cell value. @returns {string} RFC 4180 cell. */
export function csvEscape(value) {
  const text = typeof value === 'number' ? String(value) : String(value == null ? '' : value).replace(/^[=+\-@\t\r]/, match => `'${match}`);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Build RFC 4180 rows joined by CRLF. @param {unknown[][]} rows Cells by row. @returns {string} CSV text. */
export function buildCsv(rows) {
  return (Array.isArray(rows) ? rows : []).map(row => (Array.isArray(row) ? row : []).map(csvEscape).join(',')).join('\r\n');
}

/** Delay a callback and cancel its previous pending call. @param {Function} callback Function to invoke. @param {number} delayMs Delay. @returns {Function} Debounced callback. */
export function debounce(callback, delayMs) {
  let timer = null;
  return (...args) => { globalThis.clearTimeout(timer); timer = globalThis.setTimeout(() => callback(...args), delayMs); };
}

/** Return the named shift limits, or null for custom labels. @param {string} shiftId Shift id or label. @returns {{id:string,label:string,maxWeightKg:number,maxBudget:number}|null} Limits. */
export function getShiftLimits(shiftId) {
  const normalized = String(shiftId || '').trim().toUpperCase();
  return SHIFT_PRESETS.find(preset => preset.id === normalized || preset.label.toUpperCase() === normalized) || null;
}

/** Create a lazy optional Web Audio beep controller. @returns {{play:Function,setEnabled:Function,isEnabled:Function,close:Function}} Beep controls. */
export function createBeep() {
  let context = null;
  let enabled = true;
  function prime() {
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContextClass) return;
    try {
      context ||= new AudioContextClass();
      if (context.state === 'suspended') void context.resume();
    } catch { /* Audio is optional; scanning remains available. */ }
  }
  function play(kind = 'scan') {
    if (!enabled) return;
    prime();
    if (!context) return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const time = context.currentTime;
      const duration = kind === 'alert' ? 0.2 : 0.12;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(kind === 'alert' ? 410 : 880, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(0.06, time + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(time);
      oscillator.stop(time + duration);
    } catch { /* Audio is optional; scanning remains available. */ }
  }
  return { play, prime, setEnabled(value) { enabled = Boolean(value); }, isEnabled() { return enabled; }, close() { if (context) void context.close(); context = null; } };
}

/** Safely update a text node. @param {Element|null} element Target element. @param {unknown} value Text value. @returns {void} Nothing. */
export function setText(element, value) {
  if (element) element.textContent = String(value ?? '');
}

/** Safely toggle hidden state. @param {Element|null} element Target element. @param {boolean} hidden Hidden state. @returns {void} Nothing. */
export function setHidden(element, hidden) {
  if (element) element.hidden = Boolean(hidden);
}

/** Toggle the user-selected reduced-motion class on the document body. @param {boolean} reduced Motion preference. @returns {void} Nothing. */
export function applyReducedMotion(reduced) {
  if (typeof document !== 'undefined') document.body.classList.toggle('reduced-motion', Boolean(reduced));
}
