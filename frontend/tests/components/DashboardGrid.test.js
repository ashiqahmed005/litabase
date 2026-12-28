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
  return [...document.querySelectorAll('.dashboard-card .card-title')].map(el => el.textContent);
}

function search(value) {
  const input = document.getElementById('dashboard-list-search');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('DashboardGrid', () => {
  const items = [
    { id: 'd2', name: 'Retention', description: 'Returning customers', widget_count: 1, updated_at: '2026-01-11T12:00:00Z' },
    { id: 'd1', name: 'Revenue', description: 'Monthly sales', widget_count: 4, updated_at: '2026-01-10T12:00:00Z' },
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
    open.click();
    expect(onOpen).toHaveBeenCalledWith('d1');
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
