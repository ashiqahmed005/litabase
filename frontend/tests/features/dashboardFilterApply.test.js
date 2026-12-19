import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { setDashboardFilters, toastError, toastInfo } = vi.hoisted(() => ({
  setDashboardFilters: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock('../../js/features/widgets.js', () => ({
  WidgetsFeature: {
    setDashboardFilters,
    refresh: vi.fn(),
    setFilter: vi.fn(),
    render: vi.fn(),
  },
}));
vi.mock('../../js/core/router.js', () => ({ Router: { navigate: vi.fn(), onEnter: vi.fn() } }));
vi.mock('../../js/components/DashboardGrid.js', () => ({
  DashboardGrid: class DashboardGrid { mount() {} destroy() {} },
}));
vi.mock('../../js/services/dashboard.service.js', () => ({
  DashboardService: { list: vi.fn(), get: vi.fn(), create: vi.fn(), delete: vi.fn() },
}));
vi.mock('../../js/ui/modal.js', () => ({ Modal: { open: vi.fn(), close: vi.fn(), confirm: vi.fn() } }));
vi.mock('../../js/ui/toast.js', () => ({ Toast: { error: toastError, info: toastInfo, success: vi.fn() } }));
vi.mock('../../js/core/utils.js', () => ({ Utils: { debounce: callback => callback, formatDate: vi.fn() } }));

import { DashboardFeature } from '../../js/features/dashboard.js';

function renderDashboardControls() {
  document.body.innerHTML = `
    <button id="apply-dashboard-filter-btn"></button>
    <button id="clear-dashboard-filter-btn"></button>
    <input id="dashboard-data-filter" />
    <div id="dashboard-active-filter"></div>
    <input id="dashboard-widget-filter" />
    <div id="dashboards-grid"></div>
    <button id="new-dashboard-btn"></button>
    <button id="delete-dashboard-btn"></button>
    <button id="refresh-dashboard-btn"></button>
  `;
}

describe('DashboardFeature filter apply handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    renderDashboardControls();
    DashboardFeature.init();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows a useful error and applies nothing when any pair is malformed', () => {
    document.getElementById('dashboard-data-filter').value = 'region=North, status';

    document.getElementById('apply-dashboard-filter-btn').click();

    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('Filter 2 needs an equals sign'));
    expect(setDashboardFilters).not.toHaveBeenCalled();
    expect(toastInfo).not.toHaveBeenCalled();
  });

  it('reports an error and applies nothing when the filter limit is exceeded', () => {
    document.getElementById('dashboard-data-filter').value = Array.from(
      { length: 9 }, (_, i) => `column${i}=value`,
    ).join(',');

    document.getElementById('apply-dashboard-filter-btn').click();

    expect(toastError).toHaveBeenCalledWith('Use no more than 8 dashboard filters');
    expect(setDashboardFilters).not.toHaveBeenCalled();
  });

  it('applies all well-formed pairs', () => {
    document.getElementById('dashboard-data-filter').value = 'region=North|South, status=active';

    document.getElementById('apply-dashboard-filter-btn').click();

    expect(setDashboardFilters).toHaveBeenCalledWith([
      { column: 'region', op: 'eq', values: ['North', 'South'] },
      { column: 'status', op: 'eq', values: ['active'] },
    ]);
    expect(toastError).not.toHaveBeenCalled();
  });
});
