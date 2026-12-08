import { renderAdvice, selectGuidance } from '../views/advisor.js';

async function generate(app) {
  if (app.summaryPending || app.mutationPending || !app.metrics) return;
  app.summaryPending = true;
  setButtons(true);
  renderAdvice('Reviewing limits, active alerts and the current pick…', 'ANALYZING TROLLEY');
  app.clearError();
  try {
    const response = await app.analyze({ state: app.currentState(), metrics: app.metrics, alerts: app.alerts, contextNote: app.state.contextNote });
    renderAdvice(response.payload.recommendation || 'The operations service returned no recommendation.', response.payload.source === 'fallback' ? 'RULE-BASED RECOMMENDATION' : 'AI OPERATIONAL RECOMMENDATION');
    app.addJournal('Generated an operational recommendation');
  } catch (error) { app.showError(error.message); renderAdvice('The recommendation could not be loaded. Check the alert banner and try again.', 'SUMMARY UNAVAILABLE'); }
  finally { app.summaryPending = false; setButtons(false, app.mutationPending); }
}

function setButtons(loading, mutationPending = false) {
  for (const button of [document.getElementById('advisorGenerate'), document.getElementById('advisorRefresh'), ...document.querySelectorAll('[data-guidance]')]) {
    if (!button) continue;
    button.disabled = loading || mutationPending;
    if (loading) button.setAttribute('aria-busy', 'true'); else button.removeAttribute('aria-busy');
  }
  document.getElementById('advisorGenerate').textContent = loading ? 'Generating…' : 'Generate recommendation ↗';
  document.getElementById('advisorRefresh').textContent = loading ? 'Refreshing…' : '↻ Refresh';
}

async function chooseGuidance(app, button) {
  if (app.summaryPending || app.mutationPending) return;
  const guidance = button.dataset.guidance || '';
  selectGuidance(guidance);
  const remaining = app.state.contextNote.replace(/^(Check hazmat & safety compliance|Optimize remaining weight capacity|Budget & cost review|Generate shift handover brief)\.\s*/i, '');
  app.state.contextNote = `${guidance}. ${remaining}`.trim();
  document.getElementById('advisorContext').value = app.state.contextNote;
  document.getElementById('settingsContext').value = app.state.contextNote;
  app.storage.writePreferences(app.preferences());
  app.toast('Guidance focus added. Generating recommendation…');
  await generate(app);
}

/** Bind advisor context and live recommendation controls. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindAdvisor(app) {
  document.getElementById('view-advisor')?.addEventListener('click', event => {
    const button = event.target.closest('[data-guidance]');
    if (button) void chooseGuidance(app, button);
  });
  document.getElementById('advisorGenerate')?.addEventListener('click', () => void generate(app));
  document.getElementById('advisorRefresh')?.addEventListener('click', () => void generate(app));
  document.getElementById('advisorContext')?.addEventListener('input', event => {
    app.state.contextNote = event.currentTarget.value;
    document.getElementById('settingsContext').value = event.currentTarget.value;
    app.storage.writePreferences(app.preferences());
  });
}
