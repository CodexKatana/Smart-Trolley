import { setText } from '../utils.js';

/** Render the recommendation response and source label. @param {string} recommendation Recommendation text. @param {string} source Source description. @returns {void} Nothing. */
export function renderAdvice(recommendation, source) {
  setText(document.getElementById('advisorText'), recommendation);
  setText(document.getElementById('advisorSource'), source);
}

/** Set the selected guidance button and context text. @param {string} guidance Guidance label. @returns {void} Nothing. */
export function selectGuidance(guidance) {
  document.querySelectorAll('[data-guidance]').forEach(button => button.classList.toggle('selected', button.dataset.guidance === guidance));
}
