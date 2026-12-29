// ===== Router =====
// Hash-based URL router. Each page gets a shareable URL (#/connections, etc.).
// Direct dashboard URLs use #/dashboards/<id> and project scope uses ?project=<id>.
// The back/forward buttons work because navigate() calls history.pushState().

const _hooks = {};
const _changeListeners = [];
let _current = null;

function _parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  if (!raw) return { page: null, id: null, query: {}, direct: false };
  const [pathPart, queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean).map(segment => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  const query = {};
  new URLSearchParams(queryPart).forEach((value, key) => {
    if (value !== '') query[key] = value;
  });
  if (!segments.length) return { page: null, id: null, query, direct: false };
  if (segments[0] === 'dashboards' && segments.length > 1 && segments.length <= 2) {
    return { page: 'dashboard-view', id: segments[1], query, direct: true };
  }
  return { page: segments[0], id: null, query, direct: false };
}

function _hashFor(page, id, query) {
  let path;
  if (page === 'dashboard-view') path = `dashboards/${encodeURIComponent(id)}`;
  else path = page;
  const params = new URLSearchParams();
  Object.entries(query || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  });
  const search = params.toString();
  return `#/${path}${search ? `?${search}` : ''}`;
}

function _isValid(route) {
  if (!route?.page) return false;
  if (route.page === 'dashboard-view') {
    return route.direct === true && Boolean(route.id) && Boolean(document.getElementById('page-dashboard-view'));
  }
  return route.direct !== true && Boolean(document.getElementById(`page-${route.page}`));
}

function _activate(route) {
  const previous = _current;
  _current = { page: route.page, id: route.id || null, query: { ...(route.query || {}) } };
  document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
  document.querySelectorAll('.nav-item').forEach(n => {
    n.classList.remove('active');
    n.removeAttribute('aria-current');
  });

  document.getElementById(`page-${route.page}`)?.classList.remove('hidden');

  const navPage = route.page === 'dashboard-view' ? 'dashboards'
    : route.page === 'tables' || route.page === 'table-dashboard' ? 'connections'
      : route.page === 'builder' ? 'editor'
        : route.page === 'models' ? 'queries'
          : route.page === 'alerts' ? 'schedules'
            : route.page;
  const nav = document.querySelector(`.nav-item[data-page="${navPage}"]`);
  if (nav) {
    nav.classList.add('active');
    nav.setAttribute('aria-current', 'page');
  }

  _changeListeners.forEach(fn => fn(_current, previous));
  _hooks[route.page]?.(_current, previous);
}

// ── Public ────────────────────────────────────────────────────────────────────

export const Router = {

  // Register a callback that fires every time `page` is activated.
  onEnter(page, fn) {
    _hooks[page] = fn;
  },

  // Register a callback that fires before page hooks when the route changes.
  onChange(fn) {
    _changeListeners.push(fn);
    return () => {
      const index = _changeListeners.indexOf(fn);
      if (index >= 0) _changeListeners.splice(index, 1);
    };
  },

  current() {
    if (!_current) return null;
    return { ..._current, query: { ..._current.query } };
  },

  // Update the current route's query string without re-activating the page or
  // adding a history entry. Used for in-page tabs such as Settings views.
  updateQuery(patch = {}) {
    if (!_current) return;
    const query = { ..._current.query, ...(patch || {}) };
    Object.keys(query).forEach(key => {
      if (query[key] === undefined || query[key] === null || query[key] === '') delete query[key];
    });
    _current = { ..._current, query };
    const nextHash = _hashFor(_current.page, _current.id, query);
    if (location.hash !== nextHash) history.replaceState(null, '', nextHash);
  },

  // Navigate to a page, updating the browser URL.
  // Context-dependent dashboard navigation without an id never writes history.
  navigate(page, { replace = false, id = null, query = {} } = {}) {
    const route = { page, id: id || null, query: { ...(query || {}) }, direct: page === 'dashboard-view' && Boolean(id) };
    if (page === 'dashboard-view' && !route.id) {
      _activate(route);
      return;
    }
    const method = replace ? 'replaceState' : 'pushState';
    history[method](null, '', _hashFor(page, route.id, route.query));
    _activate(route);
  },

  // Called once after a successful login.
  // Activates the page from the current URL hash, or falls back to defaultPage.
  start(defaultPage = 'dashboards') {
    const route = _parseHash();
    if (_isValid(route)) {
      _activate(route);
    } else {
      Router.navigate(defaultPage, { replace: true });
    }
  },

  // Wire the browser back/forward buttons. Call once at bootstrap.
  init() {
    window.addEventListener('popstate', () => {
      const route = _parseHash();
      if (!_isValid(route)) {
        Router.navigate('dashboards', { replace: true });
        return;
      }
      _activate(route);
    });
  },
};
