// ===== Application Bootstrap =====
// Sole responsibility: initialise modules and start the app.
// If logic is tempting to add here, it belongs in a feature instead.
import { initSetup } from './features/setup.js';
import { Modal } from './ui/modal.js';
import { Router } from './core/router.js';
import { AdminFeature } from './features/admin.js';
import { AuthFeature } from './features/auth.js';
import { EditorFeature } from './features/editor.js';
import { BuilderFeature } from './features/builder.js';
import { ConnectionsFeature } from './features/connections.js';
import { QueriesFeature } from './features/queries.js';
import { ModelsFeature } from './features/models.js';
import { SchedulesFeature } from './features/schedules.js';
import { AlertsFeature } from './features/alerts.js';
import { DashboardFeature } from './features/dashboard.js';
import { WidgetsFeature } from './features/widgets.js';

document.addEventListener('DOMContentLoaded', () => {

  // Infrastructure
  Modal.init();
  Router.init(); // wire browser back/forward buttons

  // Each feature registers its own DOM events and Router.onEnter hooks.
  initSetup();
  AuthFeature.init();
  AdminFeature.init();
  EditorFeature.init();
  BuilderFeature.init();
  ConnectionsFeature.init();
  QueriesFeature.init();
  ModelsFeature.init();
  SchedulesFeature.init();
  AlertsFeature.init();
  DashboardFeature.init();
  WidgetsFeature.init();

  // Shared navigation — nav links and back buttons are not owned by any single feature.
  document.querySelectorAll('.nav-item[data-page]').forEach(item => {
    item.addEventListener('click', (e) => { e.preventDefault(); Router.navigate(item.dataset.page); });
  });
  document.querySelectorAll('.back-btn[data-page]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.preventDefault(); Router.navigate(btn.dataset.page); });
  });

  // Sidebar toggle — desktop collapses; mobile opens as overlay.
  const _sidebar = document.getElementById('sidebar');
  const _backdrop = document.getElementById('sidebar-backdrop');
  const _sidebarToggle = document.getElementById('sidebar-toggle');
  const _mobileMq = window.matchMedia('(max-width: 760px)');

  function _setSidebarExpanded(expanded, mobile = _mobileMq.matches) {
    _sidebarToggle?.setAttribute('aria-expanded', String(expanded));
    _sidebar.inert = !expanded;
    if (mobile) {
      _sidebar.classList.toggle('mobile-open', expanded);
      _backdrop?.classList.toggle('hidden', !expanded);
    } else {
      _sidebar.classList.toggle('collapsed', !expanded);
      localStorage.setItem('sidebar:collapsed', expanded ? '0' : '1');
    }
  }

  function _closeMobileSidebar(restoreFocus = true) {
    _setSidebarExpanded(false, true);
    if (restoreFocus) _sidebarToggle?.focus();
  }

  function _syncSidebar() {
    const mobile = _mobileMq.matches;
    if (mobile) {
      _sidebar.classList.remove('collapsed');
      _sidebar.classList.remove('mobile-open');
      _sidebar.inert = true;
      _sidebarToggle?.setAttribute('aria-expanded', 'false');
      _backdrop?.classList.add('hidden');
    } else {
      _sidebar.classList.remove('mobile-open');
      _backdrop?.classList.add('hidden');
      const expanded = localStorage.getItem('sidebar:collapsed') !== '1';
      _sidebar.classList.toggle('collapsed', !expanded);
      _sidebar.inert = !expanded;
      _sidebarToggle?.setAttribute('aria-expanded', String(expanded));
    }
  }

  _syncSidebar();
  _mobileMq.addEventListener?.('change', _syncSidebar);

  _sidebarToggle?.addEventListener('click', () => {
    if (_mobileMq.matches) {
      _setSidebarExpanded(!_sidebar.classList.contains('mobile-open'));
      return;
    }
    _setSidebarExpanded(_sidebar.classList.contains('collapsed'));
  });

  _backdrop?.addEventListener('click', () => {
    _closeMobileSidebar();
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && _mobileMq.matches && _sidebar.classList.contains('mobile-open')) {
      event.preventDefault();
      _closeMobileSidebar();
    }
  });

  document.querySelectorAll('.nav-item[data-page]').forEach(item => {
    item.addEventListener('click', () => {
      if (_mobileMq.matches) _closeMobileSidebar();
    });
  });

  // Kick off auth check — this is the single entry point for the app.
  AuthFeature.tryAutoLogin();
});
