import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '../../js/framework/signal.js';
import { DashboardGrid } from '../../js/components/DashboardGrid.js';

beforeEach(() => { document.body.innerHTML = '<div id="root"></div>'; });

function mountGrid(props = {}) {
  const grid = new DashboardGrid({
    items$: signal([]),
    loadError$: signal(null),
    onOpen: vi.fn(),
    onRetry: vi.fn(),
    ...props,
  });
  grid.mount(document.getElementById('root'));
  return grid;
}

function titles() {
  return [...document.querySelectorAll('.dashboard-row .card-title')].map(el => el.textContent);
}

function search(value) {
  const input = document.getElementById('dashboard-list-search');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('DashboardGrid', () => {
  const items = [
    {
      id: 'd2', name: 'Retention', description: 'Returning customers', widget_count: 1,
      updated_at: '2026-01-11T12:00:00Z', published: true, publication_stale: false,
      source_names: ['orders'], created_by_name: 'Alex Rivera',
    },
    {
      id: 'd1', name: 'Revenue', description: 'Monthly sales', widget_count: 4,
      updated_at: '2026-01-10T12:00:00Z', published: false, publication_stale: false,
      source_names: ['orders', 'customers'], created_by_name: 'Maya Chen',
    },
  ];

  it('renders dashboard rows with metadata accessible to the open button', () => {
    const onOpen = vi.fn();
    const grid = mountGrid({ items$: signal(items), onOpen, scopeLabel: 'Sales' });

    expect(document.querySelector('.dashboard-home-subtitle').textContent).toBe('2 dashboards · Sales');
    expect(titles()).toEqual(['Retention', 'Revenue']);
    const open = document.querySelector('[aria-label="Open dashboard Revenue"]');
    expect(open.getAttribute('aria-describedby')).toBe('dashboard-d1-description dashboard-d1-metadata');
    expect(document.getElementById('dashboard-d1-description').textContent).toBe('Monthly sales');
    expect(document.getElementById('dashboard-d1-metadata').textContent).toContain('4 widgets');
    const rows = [...document.querySelectorAll('.dashboard-row-button')];
    expect(rows[0].querySelector('.dashboard-row-status').textContent).toBe('Published');
    expect(rows[0].querySelector('.dashboard-row-source').textContent).toBe('orders');
    expect(rows[0].querySelector('.dashboard-row-owner').textContent).toBe('Alex Rivera');
    expect(rows[1].querySelector('.dashboard-row-status').textContent).toBe('Draft');
    expect(rows[1].querySelector('.dashboard-row-source').textContent).toBe('orders, customers');
    open.click();
    expect(onOpen).toHaveBeenCalledWith('d1');
    grid.destroy();
  });

  it('marks stale publications and hides sources the viewer cannot read', () => {
    const grid = mountGrid({
      items$: signal([{
        id: 'd3', name: 'Published weekly', widget_count: 2, updated_at: '2026-01-11T12:00:00Z',
        published: true, publication_stale: true, source_names: [],
      }]),
    });
    expect(document.querySelector('.dashboard-row-status').textContent).toBe('Published · changed');
    expect(document.querySelector('.dashboard-row-status').classList.contains('dashboard-status--changed')).toBe(true);
    expect(document.querySelector('.dashboard-row-source').textContent).toBe('Restricted');
    grid.destroy();
  });

  it('filters and sorts dashboards, and clears the search on Escape', () => {
    const grid = mountGrid({ items$: signal(items) });

    search('returning');
    expect(titles()).toEqual(['Retention']);
    expect(document.querySelector('.dashboard-list-empty').classList.contains('hidden')).toBe(true);

    search('missing');
    expect(titles()).toEqual([]);
    expect(document.querySelector('.dashboard-list').classList.contains('hidden')).toBe(true);
    expect(document.querySelector('.dashboard-list-empty').textContent).toBe('No dashboards match “missing”.');

    document.getElementById('dashboard-list-search').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(document.getElementById('dashboard-list-search').value).toBe('');
    expect(titles()).toEqual(['Retention', 'Revenue']);
    grid.destroy();
  });

  it('sorts dashboards by name ascending', () => {
    const grid = mountGrid({
      items$: signal([
        { id: 'b', name: 'Beta', widget_count: 1, updated_at: '2026-01-12T12:00:00Z' },
        { id: 'a', name: 'Alpha', widget_count: 1, updated_at: '2026-01-10T12:00:00Z' },
      ]),
    });
    const sort = document.getElementById('dashboard-list-sort');
    sort.value = 'name';
    sort.dispatchEvent(new Event('change', { bubbles: true }));
    expect(titles()).toEqual(['Alpha', 'Beta']);
    grid.destroy();
  });

  it('shows a create action in the empty state only when allowed', () => {
    const onCreate = vi.fn();
    const grid = mountGrid({
      items$: signal([]),
      canCreate: true,
      onCreate,
      scopeLabel: 'Sales',
      emptyMessage: 'No dashboards in Sales yet.',
    });
    expect(document.querySelector('.dashboard-home-subtitle').textContent).toBe('0 dashboards · Sales');
    expect(document.querySelector('.dashboard-empty').textContent).toContain('No dashboards in Sales yet.');
    document.querySelector('.dashboard-empty .btn-primary').click();
    expect(onCreate).toHaveBeenCalledOnce();
    grid.destroy();

    const unavailable = mountGrid({
      items$: signal([]),
      unavailable: true,
      canCreate: true,
      onCreate,
      emptyMessage: 'Project unavailable',
    });
    expect(document.querySelector('.dashboard-empty .btn-primary')).toBeNull();
    unavailable.destroy();
  });

  it('offers adding a data source and the sample project to admins', () => {
    const onConnect = vi.fn();
    const onTrySample = vi.fn();
    const grid = mountGrid({
      items$: signal([]),
      canConnect: true,
      onConnect,
      canTrySample: true,
      onTrySample,
      emptyMessage: 'No dashboards yet.',
    });
    expect(document.querySelector('.dashboard-empty .empty-state-copy').textContent)
      .toBe('Add a data source to start.');
    document.querySelector('.dashboard-empty .btn-primary').click();
    expect(onConnect).toHaveBeenCalledOnce();
    document.querySelector('.dashboard-empty .link-btn').click();
    expect(onTrySample).toHaveBeenCalledOnce();
    grid.destroy();
  });

  it('shows a retryable error instead of the empty state', () => {
    const onRetry = vi.fn();
    const grid = mountGrid({ loadError$: signal('Could not load dashboards. Try again.'), onRetry });
    expect(document.querySelector('[role="alert"]').textContent).toContain('Could not load dashboards');
    document.querySelector('[role="alert"] button').click();
    expect(onRetry).toHaveBeenCalledOnce();
    expect(document.querySelector('.dashboard-home')).toBeNull();
    grid.destroy();
  });
});
