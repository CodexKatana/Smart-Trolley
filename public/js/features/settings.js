import { applyReducedMotion } from '../utils.js';
import { setConfigValidation } from '../views/settings.js';

async function applyLimits(app, event) {
  event.preventDefault();
  if (app.mutationPending) return;
  const config = { maxWeightKg: Number(document.getElementById('settingsWeight').value), maxBudget: Number(document.getElementById('settingsBudget').value), contextNote: document.getElementById('settingsContext').value };
  const shiftLabel = document.getElementById('settingsShift').value.trim();
  setConfigValidation('');
  try {
    const result = await app.evaluate('updateConfig', { config, shiftLabel }, 'Applied limits and shift context');
    if (!result) return;
    app.shiftLabel = shiftLabel;
    app.syncSettings();
    app.renderAll();
    app.features.shifts.render();
    app.storage.writePreferences(app.preferences());
    app.toast('Limits and context applied.');
  } catch (error) { setConfigValidation(error.message); app.showError(error.message); }
}

function syncContext(app) {
  const value = document.getElementById('settingsContext').value;
  app.state.contextNote = value;
  document.getElementById('advisorContext').value = value;
  app.storage.writePreferences(app.preferences());
}

/** Bind limit application, context synchronization, reduced-motion and reset controls. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindSettings(app) {
  document.getElementById('settingsForm')?.addEventListener('submit', event => void applyLimits(app, event));
  for (const input of [document.getElementById('settingsWeight'), document.getElementById('settingsBudget'), document.getElementById('settingsShift'), document.getElementById('settingsContext')]) input?.addEventListener('input', () => setConfigValidation(''));
  document.getElementById('settingsContext')?.addEventListener('input', () => syncContext(app));
  document.getElementById('reducedMotion')?.addEventListener('change', event => {
    app.reducedMotion = event.currentTarget.checked;
    applyReducedMotion(app.reducedMotion);
    app.storage.writePreferences(app.preferences());
  });
}
