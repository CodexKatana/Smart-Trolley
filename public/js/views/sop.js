/** Synchronize SOP accordion disclosure indicators. @returns {void} Nothing. */
export function syncSopAccordions() {
  document.querySelectorAll('.sop-item').forEach(details => {
    details.querySelector('summary')?.setAttribute('aria-expanded', String(details.open));
    const indicator = details.querySelector('summary > i');
    if (indicator) indicator.textContent = details.open ? '−' : '＋';
  });
}

/** Bind the native details accordion state to its visible plus/minus marker. @returns {void} Nothing. */
export function bindSopAccordions() {
  document.addEventListener('toggle', event => {
    const details = event.target;
    if (!(details instanceof HTMLDetailsElement) || !details.matches('.sop-item')) return;
    details.querySelector('summary')?.setAttribute('aria-expanded', String(details.open));
    const indicator = details.querySelector('summary > i');
    if (indicator) indicator.textContent = details.open ? '−' : '＋';
  }, true);
}
