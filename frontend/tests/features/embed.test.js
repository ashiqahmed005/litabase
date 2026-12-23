import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startEmbeddedDashboard } from '../../js/embed.js';

const grantId = '11111111-1111-4111-8111-111111111111';
const dashboardId = '22222222-2222-4222-8222-222222222222';

function response(body, ok = true) {
  return Promise.resolve({ ok, json: () => Promise.resolve(body) });
}

beforeEach(() => {
  document.body.innerHTML = '<div id="embed-root" aria-busy="true"></div>';
});

describe('embedded dashboard cards', () => {
  it('renders text and KPI cards without requesting the text card or leaking HTML', async () => {
    const dashboard = {
      name: 'Executive', description: 'Quarterly', widgets: [
        { id: 'text-1', title: null, chart_type: 'text', chart_config: { content: '<img src=x onerror=alert(1)>' } },
        { id: 'metric-1', title: null, chart_type: 'metric', query_name: 'Sales',
          chart_config: { y_column: 'revenue', unit: '%', number_format: 'number' } },
      ],
    };
    const result = { columns: ['region', 'revenue'], rows: [['Web', 0]], truncated: false };
    const fetchImpl = vi.fn(url => url.endsWith('/widgets/metric-1/run')
      ? response(result) : response(dashboard));
    const locationRef = { hash: '#secret', pathname: `/embed/${grantId}/${dashboardId}`, search: '?utm=old' };
    const historyRef = { replaceState: vi.fn() };

    await startEmbeddedDashboard({ documentRef: document, locationRef, historyRef, fetchImpl });

    expect(historyRef.replaceState).toHaveBeenCalledWith(null, '', `/embed/${grantId}/${dashboardId}?utm=old`);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls.map(call => call[0])).not.toContain(
      `/api/embed/grants/${grantId}/dashboards/${dashboardId}/widgets/text-1/run`,
    );

    const text = document.querySelector('#embed-widget-title-text-1').closest('section');
    expect(document.querySelector('#embed-widget-title-text-1').textContent).toBe('Note');
    expect(text.querySelector('img')).toBeNull();
    expect(text.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(text.textContent).not.toContain('Loading results');

    const metric = document.querySelector('#embed-widget-title-metric-1').closest('section');
    expect(document.querySelector('#embed-widget-title-metric-1').textContent).toBe('KPI');
    expect(metric.querySelector('.metric-value')?.textContent).toBe('0%');
    expect(metric.querySelector('.metric-context')?.textContent).toContain('Sales');
    expect(document.getElementById('embed-root').getAttribute('aria-busy')).toBe('false');
  });

  it('rejects invalid embed links before making a request', async () => {
    const fetchImpl = vi.fn();
    await startEmbeddedDashboard({
      documentRef: document,
      locationRef: { hash: '#', pathname: '/embed/nope/nope', search: '' },
      historyRef: { replaceState: vi.fn() },
      fetchImpl,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]').textContent).toContain('invalid or expired');
  });
});
