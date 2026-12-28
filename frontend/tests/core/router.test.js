import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Router queries the DOM for page sections and nav items, and writes to
// history. Each test gets a fresh Router import + a minimal DOM fixture.

function buildDOM(pages = ['dashboards', 'connections', 'editor']) {
  document.body.innerHTML = '';
  pages.forEach(id => {
    const section = document.createElement('section');
    section.id        = `page-${id}`;
    section.className = 'page hidden';
    document.body.appendChild(section);
  });
  const nav = document.createElement('nav');
  pages.forEach(id => {
    const btn = document.createElement('button');
    btn.className   = 'nav-item';
    btn.dataset.page = id;
    nav.appendChild(btn);
  });
  document.body.appendChild(nav);
}

let Router;

beforeEach(async () => {
  vi.resetModules();
  buildDOM();
  history.replaceState(null, '', '/');
  ({ Router } = await import('../../js/core/router.js'));
});

afterEach(() => vi.restoreAllMocks());

// ─────────────────────────────────────────────────────────────────────────────
describe('Router.navigate()', () => {
  it('removes .hidden from the target page', () => {
    Router.navigate('connections');
    expect(document.getElementById('page-connections').classList.contains('hidden')).toBe(false);
  });

  it('adds .hidden to all other pages', () => {
    Router.navigate('connections');
    expect(document.getElementById('page-dashboards').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('page-editor').classList.contains('hidden')).toBe(true);
  });

  it('marks only the matching nav-item as active', () => {
    Router.navigate('connections');
    const items = document.querySelectorAll('.nav-item');
    const active = [...items].filter(el => el.classList.contains('active'));
    expect(active).toHaveLength(1);
    expect(active[0].dataset.page).toBe('connections');
  });

  it('sets aria-current="page" on the active nav item', () => {
    Router.navigate('editor');
    expect(document.querySelector('.nav-item[data-page="editor"]').getAttribute('aria-current')).toBe('page');
  });

  it('removes aria-current from previously active nav items', () => {
    Router.navigate('connections');
    Router.navigate('editor');
    expect(document.querySelector('.nav-item[data-page="connections"]').getAttribute('aria-current')).toBeNull();
  });

  it('pushes a history entry for normal pages', () => {
    const spy = vi.spyOn(history, 'pushState');
    Router.navigate('connections');
    expect(spy).toHaveBeenCalledWith(null, '', '#/connections');
  });

  it('uses replaceState when replace: true', () => {
    const replaceSpy = vi.spyOn(history, 'replaceState');
    const pushSpy    = vi.spyOn(history, 'pushState');
    Router.navigate('connections', { replace: true });
    expect(replaceSpy).toHaveBeenCalledWith(null, '', '#/connections');
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('does NOT push history for context pages (dashboard-view)', () => {
    // Add the context page to the DOM so the router can find it
    const s = document.createElement('section');
    s.id = 'page-dashboard-view'; s.className = 'page hidden';
    document.body.appendChild(s);

    const spy = vi.spyOn(history, 'pushState');
    Router.navigate('dashboard-view');
    expect(spy).not.toHaveBeenCalled();
  });

  it('fires the registered onEnter hook for the page', () => {
    const spy = vi.fn();
    Router.onEnter('connections', spy);
    Router.navigate('connections');
    expect(spy).toHaveBeenCalledOnce();
  });

  it("does not fire another page's hook", () => {
    const spy = vi.fn();
    Router.onEnter('editor', spy);
    Router.navigate('connections');
    expect(spy).not.toHaveBeenCalled();
  });

  it('keeps the Connections nav item active for the table dashboard draft page', () => {
    buildDOM(['dashboards', 'connections', 'table-dashboard']);
    Router.navigate('table-dashboard');
    expect(document.querySelector('.nav-item[data-page="connections"]').classList.contains('active')).toBe(true);
    expect(document.querySelector('.nav-item[data-page="connections"]').getAttribute('aria-current')).toBe('page');
    expect(document.getElementById('page-table-dashboard').classList.contains('hidden')).toBe(false);
  });

  it('keeps the parent nav item active for secondary tool pages', () => {
    buildDOM(['editor', 'builder', 'queries', 'models', 'schedules', 'alerts']);
    for (const [page, parent] of [['builder', 'editor'], ['models', 'queries'], ['alerts', 'schedules']]) {
      Router.navigate(page);
      const nav = document.querySelector(`.nav-item[data-page="${parent}"]`);
      expect(nav.classList.contains('active')).toBe(true);
      expect(nav.getAttribute('aria-current')).toBe('page');
      expect(document.querySelector('.nav-item.active')).toBe(nav);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Router.start()', () => {
  it('activates the page matching the current URL hash', () => {
    history.replaceState(null, '', '#/connections');
    Router.start('dashboards');
    expect(document.getElementById('page-connections').classList.contains('hidden')).toBe(false);
  });

  it('falls back to defaultPage when hash is empty', () => {
    history.replaceState(null, '', '/');
    Router.start('dashboards');
    expect(document.getElementById('page-dashboards').classList.contains('hidden')).toBe(false);
  });

  it('falls back to defaultPage when hash points to an unknown route', () => {
    history.replaceState(null, '', '#/does-not-exist');
    Router.start('dashboards');
    expect(document.getElementById('page-dashboards').classList.contains('hidden')).toBe(false);
  });

  it('falls back to defaultPage when hash points to a context page', () => {
    history.replaceState(null, '', '#/dashboard-view');
    Router.start('dashboards');
    expect(document.getElementById('page-dashboards').classList.contains('hidden')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Router.init() — popstate handling', () => {
  it('activates the hash page on popstate', () => {
    Router.init();
    history.replaceState(null, '', '#/editor');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.getElementById('page-editor').classList.contains('hidden')).toBe(false);
  });

  it('falls back to dashboards on popstate with empty hash', () => {
    Router.init();
    history.replaceState(null, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.getElementById('page-dashboards').classList.contains('hidden')).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('Router project-scoped dashboard routes', () => {
  it('adds the dashboard view page and pushes direct dashboard links with project scope', async () => {
    const section = document.createElement('section');
    section.id = 'page-dashboard-view';
    section.className = 'page hidden';
    document.body.appendChild(section);
    const dashboardsNav = document.querySelector('.nav-item[data-page="dashboards"]');
    if (!dashboardsNav) {
      const nav = document.querySelector('nav');
      const item = document.createElement('button');
      item.className = 'nav-item';
      item.dataset.page = 'dashboards';
      nav.appendChild(item);
    }
    const spy = vi.spyOn(history, 'pushState');
    Router.navigate('dashboard-view', { id: 'dash 1', query: { project: 'project-1' } });

    expect(spy).toHaveBeenCalledWith(null, '', '#/dashboards/dash%201?project=project-1');
    expect(Router.current()).toEqual({
      page: 'dashboard-view',
      id: 'dash 1',
      query: { project: 'project-1' },
    });
    expect(document.getElementById('page-dashboard-view').classList.contains('hidden')).toBe(false);
  });

  it('activates direct links with project query on start and rejects unknown dashboard pages', () => {
    const section = document.createElement('section');
    section.id = 'page-dashboard-view';
    section.className = 'page hidden';
    document.body.appendChild(section);

    history.replaceState(null, '', '#/dashboards/dash-1?project=p1');
    Router.start('dashboards');
    expect(Router.current()).toMatchObject({
      page: 'dashboard-view', id: 'dash-1', query: { project: 'p1' },
    });

    section.remove();
    history.replaceState(null, '', '#/dashboards/dash-1?project=p1');
    Router.start('dashboards');
    expect(Router.current()).toMatchObject({ page: 'dashboards', id: null, query: {} });
  });

  it('keeps legacy dashboard list links working without project scope', () => {
    history.replaceState(null, '', '#/dashboards');
    Router.start('connections');
    expect(Router.current()).toMatchObject({ page: 'dashboards', id: null, query: {} });
  });

  it('notifies change listeners before page hooks and supports unsubscribe', () => {
    const order = [];
    const onChange = Router.onChange(route => order.push(`change:${route.page}`));
    Router.onEnter('connections', route => order.push(`enter:${route.page}`));
    Router.navigate('connections', { query: { project: 'p1' } });
    expect(order).toEqual(['change:connections', 'enter:connections']);
    onChange();
    Router.navigate('editor');
    expect(order).toEqual(['change:connections', 'enter:connections']);
  });
});
