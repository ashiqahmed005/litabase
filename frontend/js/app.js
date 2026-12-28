// ===== Application Bootstrap =====
// Sole responsibility: initialise modules and start the app.
// If logic is tempting to add here, it belongs in a feature instead.
import { initSetup } from './features/setup.js';
import { Modal } from './ui/modal.js';
import { Theme } from './ui/theme.js';
import { hydrateIcons } from './ui/icons.js';
import { Router } from './core/router.js';
import { AdminFeature } from './features/admin.js';
import { AuthFeature } from './features/auth.js';
import { ProjectFeature } from './features/project.js';
import { EditorFeature } from './features/editor.js';
import { BuilderFeature } from './features/builder.js';
import { ConnectionsFeature } from './features/connections.js';
import { TablesFeature } from './features/tables.js';
import { TableDashboardFeature } from './features/tableDashboard.js';
import { QueriesFeature } from './features/queries.js';
import { ModelsFeature } from './features/models.js';
import { SchedulesFeature } from './features/schedules.js';
import { AlertsFeature } from './features/alerts.js';
import { AgentsFeature } from './features/agents.js';
import { DashboardFeature } from './features/dashboard.js';
import { SampleFeature } from './features/sample.js';
import { WidgetsFeature } from './features/widgets.js';

document.addEventListener('DOMContentLoaded', () => {

  // Infrastructure
  hydrateIcons(document);
  Modal.init();
  Theme.init();
  Router.init(); // wire browser back/forward buttons

  // Each feature registers its own DOM events and Router.onEnter hooks.
  ProjectFeature.init();
  initSetup();
  AuthFeature.init();
  AdminFeature.init();
  EditorFeature.init();
  BuilderFeature.init();
  ConnectionsFeature.init();
  TablesFeature.init();
  TableDashboardFeature.init();
  QueriesFeature.init();
  ModelsFeature.init();
  SchedulesFeature.init();
  AlertsFeature.init();
  AgentsFeature.init();
  DashboardFeature.init();
  SampleFeature.init();
  WidgetsFeature.init();

  // Shared navigation — nav links and back buttons are not owned by any single feature.
  document.querySelectorAll('.nav-item[data-page]').forEach(item => {
    item.addEventListener('click', (e) => { e.preventDefault(); ProjectFeature.navigateTo(item.dataset.page); });
  });
  document.querySelectorAll('.back-btn[data-page], .page-nav-btn[data-page]').forEach(btn => {
    btn.addEventListener('click', (e) => { e.preventDefault(); ProjectFeature.navigateTo(btn.dataset.page); });
  });

  // Sidebar toggle — desktop collapses; mobile opens as overlay.
  const _sidebar = document.getElementById('sidebar');
  const _backdrop = document.getElementById('sidebar-backdrop');
  const _sidebarToggle = document.getElementById('sidebar-toggle');
  const _sidebarClose = document.getElementById('sidebar-close');
  const _header = document.getElementById('header');
  const _mainContent = document.querySelector('.main-content');
  const _mobileMq = window.matchMedia('(max-width: 760px)');
  let _lastSidebarFocus = null;

  const _getSidebarFocusable = () => [..._sidebar.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter(element => {
    if (element.closest('[hidden], [inert], .hidden, [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });

  function _setMobileBackgroundInert(inert) {
    for (const element of [_header, _mainContent]) {
      if (!element) continue;
      element.inert = inert;
      if (inert) element.setAttribute('aria-hidden', 'true');
      else element.removeAttribute('aria-hidden');
    }
  }

  function _setSidebarDialogState(open) {
    if (open) {
      _sidebar.setAttribute('role', 'dialog');
      _sidebar.setAttribute('aria-modal', 'true');
    } else {
      _sidebar.removeAttribute('role');
      _sidebar.removeAttribute('aria-modal');
    }
  }

  function _focusSidebar() {
    _getSidebarFocusable()[0]?.focus();
  }

  function _setSidebarExpanded(expanded, mobile = _mobileMq.matches) {
    _sidebarToggle?.setAttribute('aria-expanded', String(expanded));
    if (mobile) {
      _sidebar.inert = !expanded;
      _sidebar.classList.toggle('mobile-open', expanded);
      _backdrop?.classList.toggle('hidden', !expanded);
      _setSidebarDialogState(expanded);
      if (expanded) _focusSidebar();
      _setMobileBackgroundInert(expanded);
    } else {
      _sidebar.inert = !expanded;
      _sidebar.classList.toggle('collapsed', !expanded);
      _setMobileBackgroundInert(false);
      _setSidebarDialogState(false);
      localStorage.setItem('sidebar:collapsed', expanded ? '0' : '1');
    }
  }

  function _closeMobileSidebar(restoreFocus = true) {
    _setSidebarExpanded(false, true);
    if (restoreFocus) _sidebarToggle?.focus();
    _lastSidebarFocus = null;
  }

  function _syncSidebar() {
    const mobile = _mobileMq.matches;
    if (mobile) {
      const focusWasInSidebar = _sidebar.contains(document.activeElement) || _sidebar.contains(_lastSidebarFocus);
      _sidebar.classList.remove('collapsed');
      _sidebar.classList.remove('mobile-open');
      _sidebar.inert = true;
      _setMobileBackgroundInert(false);
      _setSidebarDialogState(false);
      _sidebarToggle?.setAttribute('aria-expanded', 'false');
      _backdrop?.classList.add('hidden');
      if (focusWasInSidebar) _sidebarToggle?.focus();
      _lastSidebarFocus = null;
    } else {
      const focusWasInSidebar = _sidebar.contains(document.activeElement) || _sidebar.contains(_lastSidebarFocus);
      _sidebar.classList.remove('mobile-open');
      _backdrop?.classList.add('hidden');
      _setMobileBackgroundInert(false);
      _setSidebarDialogState(false);
      const expanded = localStorage.getItem('sidebar:collapsed') !== '1';
      _sidebar.classList.toggle('collapsed', !expanded);
      _sidebar.inert = !expanded;
      _sidebarToggle?.setAttribute('aria-expanded', String(expanded));
      if (focusWasInSidebar && (!expanded || _sidebarClose === document.activeElement || _sidebarClose === _lastSidebarFocus)) {
        _sidebarToggle?.focus();
      }
      _lastSidebarFocus = null;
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

  _sidebarClose?.addEventListener('click', () => {
    _closeMobileSidebar();
  });

  document.addEventListener('keydown', event => {
    if (!_mobileMq.matches || !_sidebar.classList.contains('mobile-open')) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      _closeMobileSidebar();
      return;
    }

    if (event.key !== 'Tab') return;
    const focusable = _getSidebarFocusable();
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first) {
      event.preventDefault();
      return;
    }

    if (event.shiftKey && (document.activeElement === first || !_sidebar.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !_sidebar.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  });

  document.addEventListener('focusin', event => {
    if (_sidebar.contains(event.target)) _lastSidebarFocus = event.target;
    if (_mobileMq.matches && _sidebar.classList.contains('mobile-open') && !_sidebar.contains(event.target)) {
      _focusSidebar();
      return;
    }
    if (event.target !== document.body && event.target !== document.documentElement && !_sidebar.contains(event.target)) {
      _lastSidebarFocus = null;
    }
  });

  document.querySelectorAll('.nav-item[data-page]').forEach(item => {
    item.addEventListener('click', () => {
      if (_mobileMq.matches) _closeMobileSidebar();
    });
  });

  // Account menu — houses identity and sign-out without crowding the header.
  const _accountBtn = document.getElementById('account-menu-btn');
  const _accountMenu = document.getElementById('account-menu-popover');
  const _accountWrap = _accountBtn?.closest('.account-menu');

  function _setAccountMenu(open, { restoreFocus = false } = {}) {
    if (!_accountBtn || !_accountMenu) return;
    _accountMenu.classList.toggle('hidden', !open);
    _accountBtn.setAttribute('aria-expanded', String(open));
    if (!open && restoreFocus) _accountBtn.focus();
    if (open) _accountMenu.querySelector('[role="menuitem"]')?.focus();
  }

  _accountBtn?.addEventListener('click', () => {
    _setAccountMenu(_accountMenu?.classList.contains('hidden'));
  });

  document.addEventListener('click', event => {
    if (!_accountMenu || _accountMenu.classList.contains('hidden')) return;
    if (!_accountWrap?.contains(event.target)) _setAccountMenu(false);
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || _accountMenu?.classList.contains('hidden')) return;
    event.preventDefault();
    _setAccountMenu(false, { restoreFocus: true });
  });

  // Kick off auth check — this is the single entry point for the app.
  AuthFeature.tryAutoLogin();
});
