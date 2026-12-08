import { setText } from '../utils.js';

/** Synchronize settings form values from API trolley state. @param {object} app Shared app context. @returns {void} Nothing. */
export function syncSettings(app) {
  const weight = document.getElementById('settingsWeight');
  const budget = document.getElementById('settingsBudget');
  const context = document.getElementById('settingsContext');
  const advisor = document.getElementById('advisorContext');
  const settingsShift = document.getElementById('settingsShift');
  const shift = document.getElementById('shiftLabel');
  if (weight) weight.value = String(app.state.maxWeightKg);
  if (budget) budget.value = String(app.state.maxBudget);
  if (context) context.value = app.state.contextNote;
  if (advisor) advisor.value = app.state.contextNote;
  if (settingsShift) settingsShift.value = app.shiftLabel;
  if (shift) shift.value = app.shiftLabel;
}

/** Show or clear the settings validation message. @param {string} message User-facing error. @returns {void} Nothing. */
export function setConfigValidation(message) {
  const target = document.getElementById('x12-config-validation');
  if (!target) return;
  target.textContent = message;
  target.hidden = !message;
  const weight = document.getElementById('settingsWeight');
  const budget = document.getElementById('settingsBudget');
  weight?.setAttribute('aria-invalid', String(Boolean(message)));
  budget?.setAttribute('aria-invalid', String(Boolean(message)));
}
