import { SHIFT_PRESETS } from '../constants.js';
import { escapeHtml, formatCurrency, formatNumber } from '../utils.js';

function currentPreset(app) {
  return SHIFT_PRESETS.find(preset => preset.label === app.shiftLabel && preset.maxWeightKg === app.state.maxWeightKg && preset.maxBudget === app.state.maxBudget) || null;
}

function renderSwitcher(app) {
  const current = document.getElementById('x11-shift-current');
  const trigger = document.getElementById('x11-shift-trigger');
  const preset = currentPreset(app);
  if (current) current.textContent = preset ? `Shift ${preset.id}` : 'Custom';
  if (trigger) trigger.setAttribute('aria-label', preset ? `Shift preset: ${preset.label}` : 'Custom shift settings');
}

function renderOptions(app) {
  const host = document.getElementById('x11-shift-options');
  if (!host) return;
  const selected = SHIFT_PRESETS.findIndex(item => item === currentPreset(app));
  const options = SHIFT_PRESETS.map((preset, index) => `<button class="x11-shift-option" type="button" role="option" aria-selected="${selected === index}" data-preset-index="${index}"><b>${escapeHtml(preset.label)}</b><small>${formatNumber(preset.maxWeightKg, 3)} kg · ${formatCurrency(preset.maxBudget)}</small><span>${selected === index ? 'CURRENT' : 'APPLY'}</span></button>`);
  options.push(`<button class="x11-shift-option x11-custom-option" type="button" role="option" aria-selected="${selected < 0}" data-preset-index="custom"><b>Custom</b><small>Keep current label and limits</small><span>${selected < 0 ? 'CURRENT' : 'SELECT'}</span></button>`);
  host.innerHTML = options.join('');
}

async function applyPreset(app, index) {
  const preset = SHIFT_PRESETS[index];
  const trigger = document.getElementById('x11-shift-trigger');
  if (!preset || app.mutationPending || app.summaryPending) return;
  if (trigger) { trigger.disabled = true; trigger.setAttribute('aria-busy', 'true'); }
  try {
    const result = await app.evaluate('updateConfig', { config: { maxWeightKg: preset.maxWeightKg, maxBudget: preset.maxBudget, contextNote: app.state.contextNote }, shiftLabel: preset.label }, `Applied shift preset · ${preset.label}`);
    if (!result) return;
    app.shiftLabel = preset.label;
    app.storage.writePreferences(app.preferences());
    app.syncSettings();
    app.renderAll();
    renderSwitcher(app);
    renderOptions(app);
    app.toast(`${preset.label} limits applied.`);
    closeMenu(false);
  } catch (error) { app.showError(error.message); }
  finally { if (trigger) { trigger.disabled = false; trigger.removeAttribute('aria-busy'); } }
}

function closeMenu(returnFocus) {
  const panel = document.getElementById('x11-shift-popover');
  const trigger = document.getElementById('x11-shift-trigger');
  if (panel) panel.hidden = true;
  if (trigger) { trigger.setAttribute('aria-expanded', 'false'); if (returnFocus) trigger.focus(); }
}

function openMenu(app) {
  const panel = document.getElementById('x11-shift-popover');
  const trigger = document.getElementById('x11-shift-trigger');
  if (!panel || !trigger || app.paletteOpen) return;
  renderOptions(app);
  panel.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  (panel.querySelector('[aria-selected="true"]') || panel.querySelector('[role="option"]'))?.focus();
}

/** Bind the editable label and preset switcher, applying both server limits together. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindShifts(app) {
  renderSwitcher(app);
  document.getElementById('x11-shift-trigger')?.addEventListener('click', () => document.getElementById('x11-shift-popover').hidden ? openMenu(app) : closeMenu(false));
  document.getElementById('x11-shift-options')?.addEventListener('click', event => {
    const option = event.target.closest('[data-preset-index]');
    if (!option) return;
    if (option.dataset.presetIndex === 'custom') { closeMenu(true); return; }
    void applyPreset(app, Number(option.dataset.presetIndex));
  });
  document.getElementById('x11-shift-trigger')?.addEventListener('keydown', event => { if (['ArrowDown', 'Enter', ' '].includes(event.key)) { event.preventDefault(); openMenu(app); } });
  document.getElementById('x11-shift-options')?.addEventListener('keydown', event => shiftKeys(event));
  for (const input of [document.getElementById('shiftLabel'), document.getElementById('settingsShift')]) input?.addEventListener('input', event => {
    app.shiftLabel = event.currentTarget.value.trim().slice(0, 80);
    if (input.id === 'shiftLabel') document.getElementById('settingsShift').value = event.currentTarget.value;
    else document.getElementById('shiftLabel').value = event.currentTarget.value;
    app.syncJournalAndItems();
    renderSwitcher(app);
    app.storage.writePreferences(app.preferences());
  });
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('.x11-shift-switcher')) closeMenu(false);
  });
  app.features.shifts = { close: () => closeMenu(false), render: () => { renderSwitcher(app); renderOptions(app); } };
}

function shiftKeys(event) {
  const options = [...document.getElementById('x11-shift-options').querySelectorAll('[role="option"]')];
  const index = options.indexOf(event.target.closest('[role="option"]'));
  if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); return; }
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) { event.preventDefault(); options[next]?.focus(); }
}
