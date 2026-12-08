import { TOUR_STEPS } from '../constants.js';
import { setText } from '../utils.js';

let index = 0;
let scrollHandler = null;
let resizeHandler = null;
let frame = 0;
let controller = null;

function positionTour() {
  const ring = document.getElementById('x10-tour-ring');
  const step = TOUR_STEPS[index];
  const tour = document.getElementById('x10-tour');
  if (!ring || !step || tour.hidden) return;
  const rects = step.selector.split(',').map(selector => document.querySelector(selector.trim())).filter(node => node?.getClientRects().length);
  if (!rects.length) { ring.hidden = true; return; }
  const left = Math.min(...rects.map(node => node.getBoundingClientRect().left)) - 6;
  const top = Math.min(...rects.map(node => node.getBoundingClientRect().top)) - 6;
  const right = Math.max(...rects.map(node => node.getBoundingClientRect().right)) + 6;
  const bottom = Math.max(...rects.map(node => node.getBoundingClientRect().bottom)) + 6;
  ring.style.left = `${Math.max(4, left)}px`;
  ring.style.top = `${Math.max(4, top)}px`;
  ring.style.width = `${Math.max(0, Math.min(innerWidth - Math.max(4, left), right - left))}px`;
  ring.style.height = `${Math.max(0, Math.min(innerHeight - Math.max(4, top), bottom - top))}px`;
  ring.hidden = false;
}

function schedulePosition(app) {
  if (frame) cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => { frame = 0; positionTour(); });
}

function removeListeners() {
  if (scrollHandler) window.removeEventListener('scroll', scrollHandler, true);
  if (resizeHandler) window.removeEventListener('resize', resizeHandler);
  scrollHandler = null;
  resizeHandler = null;
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

function closeTour() {
  const tour = document.getElementById('x10-tour');
  if (tour && controller?.isOpen(tour)) controller.close(tour);
  else { if (tour) tour.hidden = true; removeListeners(); }
  document.getElementById('x10-tour-ring').hidden = true;
}

function setStep(app, nextIndex) {
  index = Math.max(0, Math.min(TOUR_STEPS.length - 1, nextIndex));
  const step = TOUR_STEPS[index];
  if (app.activeView !== step.view) app.showView(step.view);
  setText(document.getElementById('x10-tour-title'), step.title);
  setText(document.getElementById('x10-tour-copy'), step.copy);
  setText(document.getElementById('x10-tour-count'), `${index + 1} / ${TOUR_STEPS.length}`);
  document.getElementById('x10-tour-back').disabled = index === 0;
  document.getElementById('x10-tour-next').textContent = index === TOUR_STEPS.length - 1 ? 'Finish' : 'Next';
  document.querySelector(step.selector.split(',')[0].trim())?.scrollIntoView({ behavior: app.reducedMotion ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
  schedulePosition(app);
}

function startTour(app, opener = document.activeElement) {
  const tour = document.getElementById('x10-tour');
  if (!tour) return;
  if (!tour.hidden) { closeTour(); return; }
  app.showView('command');
  index = 0;
  document.getElementById('x10-tour-ring').hidden = false;
  scrollHandler = () => schedulePosition(app);
  resizeHandler = () => schedulePosition(app);
  window.addEventListener('scroll', scrollHandler, { capture: true, passive: true });
  window.addEventListener('resize', resizeHandler, { passive: true });
  controller.open(tour, opener, document.getElementById('x10-tour-next'), () => {
    removeListeners();
    document.getElementById('x10-tour-ring').hidden = true;
  }, false);
  setStep(app, 0);
}

function action(app, value) {
  if (value === 'skip' || (value === 'next' && index === TOUR_STEPS.length - 1)) { closeTour(); return; }
  setStep(app, index + (value === 'back' ? -1 : 1));
}

/** Bind the guided demo spotlight, controls, keyboard movement and cleanup. @param {object} app Shared app context. @param {object} dialogs Shared dialog controller. @returns {void} Nothing. */
export function bindTour(app, dialogs) {
  controller = dialogs;
  app.features.tour = { start: opener => startTour(app, opener), close: closeTour };
  document.getElementById('x10-guided-demo')?.addEventListener('click', event => startTour(app, event.currentTarget));
  document.getElementById('x10-tour')?.addEventListener('click', event => {
    const button = event.target.closest('[data-x10-tour-action]');
    if (button) action(app, button.dataset.x10TourAction);
  });
  document.addEventListener('keydown', event => {
    if (document.getElementById('x10-tour').hidden || !['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    event.preventDefault();
    action(app, event.key === 'ArrowRight' ? 'next' : 'back');
  }, true);
  window.addEventListener('pagehide', closeTour);
}
