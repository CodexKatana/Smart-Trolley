const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';

function visibleFocusables(element) {
  return [...element.querySelectorAll(FOCUSABLE)].filter(node => !node.hidden && node.getAttribute('aria-hidden') !== 'true' && node.getClientRects().length > 0);
}

function focusInside(entry) {
  const target = entry.initialFocus || visibleFocusables(entry.element)[0] || entry.element;
  target.focus();
}

function trapTab(event, element) {
  const nodes = visibleFocusables(element);
  const first = nodes[0], last = nodes[nodes.length - 1];
  if (!first) { event.preventDefault(); element.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === element)) { event.preventDefault(); last.focus(); }
  if (!event.shiftKey && (document.activeElement === last || !element.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
}

/** Create one shared modal stack with focus return, trapping and background inertness. @param {Element|null} background Application root. @returns {object} Dialog controls. */
export function createDialogController(background) {
  const stack = [];
  function find(element) { return stack.find(entry => entry.element === element); }
  function finish(entry, restoreFocus) {
    const index = stack.indexOf(entry);
    if (index < 0) return;
    stack.splice(index, 1);
    if (stack.every(item => !item.modal) && background) background.inert = false;
    entry.onClose?.();
    if (restoreFocus && entry.opener?.isConnected) entry.opener.focus();
  }
  function handleKeydown(event) {
    const top = stack.at(-1);
    if (!top) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closeTop(); return; }
    if (event.key === 'Tab') trapTab(event, top.element);
  }
  document.addEventListener('keydown', handleKeydown, true);
  function open(element, opener = document.activeElement, initialFocus = null, onClose = null, modal = true) {
    if (!element || find(element)) return;
    const entry = { element, opener, initialFocus, onClose, modal, restoreFocus: true };
    stack.push(entry);
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-modal', String(modal));
    element.tabIndex = element.tabIndex < 0 ? -1 : element.tabIndex;
    if (modal && background) background.inert = true;
    if (element instanceof HTMLDialogElement) { if (!element.open) element.showModal(); }
    else element.hidden = false;
    element.addEventListener('close', () => finish(entry, entry.restoreFocus), { once: true });
    focusInside(entry);
  }
  function close(element, restoreFocus = true) {
    const entry = find(element);
    if (!entry) return;
    entry.restoreFocus = restoreFocus;
    if (element instanceof HTMLDialogElement && element.open) element.close();
    else element.hidden = true;
    finish(entry, restoreFocus);
  }
  function closeTop() { const entry = stack.at(-1); if (entry) close(entry.element); }
  return { open, close, closeTop, isOpen: element => Boolean(find(element)), top: () => stack.at(-1)?.element || null, destroy: () => document.removeEventListener('keydown', handleKeydown, true) };
}
