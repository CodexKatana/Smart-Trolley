/** Switch visible sidebar view and release camera resources on view changes. @param {object} app Shared app context. @param {string} name View key. @returns {void} Nothing. */
export function showView(app, name) {
  const views = [...document.querySelectorAll('.view')];
  const target = views.find(view => view.dataset.view === name || view.id === `view-${name}`);
  if (!target) return;
  if (name !== 'command') app.features.camera?.close(false);
  app.activeView = name;
  views.forEach(view => view.classList.toggle('active', view === target));
  document.querySelectorAll('.nav-link').forEach(link => {
    const selected = link.dataset.view === name;
    link.classList.toggle('active', selected);
    if (selected) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  document.getElementById('viewCrumb').textContent = target.dataset.title || 'Operations';
  closeDrawer();
  window.scrollTo({ top: 0, behavior: app.initializing || app.reducedMotion ? 'auto' : 'smooth' });
}

/** Close the responsive navigation drawer. @returns {void} Nothing. */
export function closeDrawer() {
  document.getElementById('sidebar')?.classList.remove('open');
  document.getElementById('drawerShade')?.classList.remove('visible');
  const toggle = document.getElementById('sidebarToggle');
  if (toggle) { toggle.setAttribute('aria-expanded', 'false'); toggle.setAttribute('aria-label', 'Open navigation'); }
}

/** Bind navigation, responsive sidebar and brand-home controls. @param {object} app Shared app context. @returns {void} Nothing. */
export function bindNavigation(app) {
  document.getElementById('sidebar')?.addEventListener('click', event => {
    const button = event.target.closest('.nav-link');
    if (button) app.showView(button.dataset.view);
  });
  document.querySelector('.brand')?.addEventListener('click', event => { event.preventDefault(); app.showView('command'); });
  document.getElementById('sidebarToggle')?.addEventListener('click', () => toggleSidebar());
  document.getElementById('drawerShade')?.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.getElementById('sidebar')?.classList.contains('open')) closeDrawer();
  });
  window.addEventListener('resize', () => {
    if (window.matchMedia('(max-width: 1080px)').matches) { document.getElementById('sidebar')?.classList.remove('collapsed'); document.body.classList.remove('sidebar-collapsed'); }
    closeDrawer();
  });
  document.getElementById('quickbarAlerts')?.addEventListener('click', () => {
    app.showView('command');
    requestAnimationFrame(() => document.getElementById('activeAlerts')?.scrollIntoView({ behavior: app.reducedMotion ? 'auto' : 'smooth', block: 'center' }));
  });
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('sidebarToggle');
  if (!sidebar || !toggle) return;
  if (window.matchMedia('(max-width: 1080px)').matches) {
    const open = sidebar.classList.toggle('open');
    document.getElementById('drawerShade')?.classList.toggle('visible', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    return;
  }
  const collapsed = sidebar.classList.toggle('collapsed');
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  toggle.setAttribute('aria-expanded', String(!collapsed));
  toggle.setAttribute('aria-label', collapsed ? 'Expand navigation' : 'Collapse navigation');
}
