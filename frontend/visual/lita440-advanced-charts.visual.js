import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const user = { id: 'admin-1', name: 'Alex Rivera', email: 'alex@example.test', role: 'admin' };
const dashboardId = 'dashboard-440';
const queryId = 'query-440';

const chartResult = {
  columns: [
    'month', 'revenue', 'target', 'share', 'source', 'target_stage', 'value',
    'x_label', 'row_label', 'channel', 'score', 'referrer',
  ],
  rows: [
    ['Jan', 1200, 1500, 25, 'Web', 'Direct', 100, 'Q1', 'North', 'Direct', 72, 'Email'],
    ['Feb', 1800, 1600, 50, 'Retail', 'Organic', 60, 'Q2', 'South', 'Partner', 68, 'Paid'],
    ['Mar', 1400, 1700, 75, 'Partner', 'Paid', 40, 'Q3', 'East', 'Online', 81, 'Organic'],
  ],
  rowCount: 3,
};

function initialWidgets() {
  return [
    {
      id: 'widget-bar',
      title: 'Revenue by month',
      query_id: queryId,
      chart_type: 'bar',
      chart_config: {
        x_column: 'month', y_column: 'revenue',
        x_label: 'Month', y_label: 'Revenue',
        unit: 'USD', number_format: 'compact',
      },
      layout: { size: 'md', cols: 6 },
    },
    {
      id: 'widget-pie',
      title: 'Channel share',
      query_id: queryId,
      chart_type: 'pie',
      chart_config: {
        x_column: 'channel', y_column: 'share',
        x_label: 'Channel', y_label: 'Share',
        show_legend: true,
      },
      layout: { size: 'md', cols: 6 },
    },
    {
      id: 'widget-area',
      title: 'Revenue vs target',
      query_id: queryId,
      chart_type: 'area_stacked',
      chart_config: {
        x_column: 'month', y_column: 'revenue', y_columns: ['revenue', 'target'],
        x_label: 'Month', y_label: 'Revenue',
        unit: 'USD', number_format: 'compact',
        show_legend: true, legend_position: 'right', show_grid: true,
      },
      layout: { size: 'lg', cols: 12 },
    },
    {
      id: 'widget-combo',
      title: 'Revenue and target',
      query_id: queryId,
      chart_type: 'combo',
      chart_config: {
        x_column: 'month', y_column: 'revenue', y_columns: ['revenue', 'target'],
        combo_line_columns: ['target'],
        x_label: 'Month', y_label: 'Revenue', unit: 'USD',
      },
      layout: { size: 'md', cols: 6 },
    },
    {
      id: 'widget-heatmap',
      title: 'Quarterly matrix',
      query_id: queryId,
      chart_type: 'heatmap',
      chart_config: {
        x_column: 'x_label', row_column: 'row_label', value_column: 'share',
        x_label: 'Quarter', y_label: 'Share', number_format: 'number',
      },
      layout: { size: 'md', cols: 6 },
    },
    {
      id: 'widget-sankey',
      title: 'Acquisition flow',
      query_id: queryId,
      chart_type: 'sankey',
      chart_config: {
        source_column: 'source', target_column: 'target_stage', value_column: 'value',
        x_label: 'Source', y_label: 'Flow', unit: 'pts', number_format: 'number',
      },
      layout: { size: 'md', cols: 6 },
    },
    {
      id: 'widget-gauge',
      title: 'Health score',
      query_id: queryId,
      chart_type: 'gauge',
      chart_config: {
        x_column: 'month', y_column: 'score',
        x_label: 'Month', y_label: 'Score', unit: 'pts', number_format: 'number',
      },
      layout: { size: 'md', cols: 6 },
    },
  ];
}

let dashboardState;
let updatePayloads;

test.beforeEach(async ({ page }) => {
  dashboardState = {
    id: dashboardId,
    name: 'Advanced charting',
    description: 'LITA-440 chart coverage',
    widget_count: 7,
    updated_at: '2026-01-12T12:00:00Z',
    widgets: initialWidgets(),
  };
  updatePayloads = [];
  await page.addInitScript(() => {
    if (!localStorage.getItem('litabase_token')) localStorage.setItem('litabase_token', 'visual-test');
    if (!localStorage.getItem('litabase:theme')) localStorage.setItem('litabase:theme', 'light');
  });
  await page.route('**/*', route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== 'http://litabase.test') return route.abort();
    if (pathname.startsWith('/api/')) {
      const key = `${request.method()} ${pathname}`;
      if (request.method() === 'PUT' && pathname.startsWith(`/api/dashboards/${dashboardId}/widgets/`)) {
        const widgetId = decodeURIComponent(pathname.split('/').pop());
        const payload = request.postDataJSON();
        updatePayloads.push({ widgetId, payload });
        const widget = dashboardState.widgets.find(item => item.id === widgetId);
        if (widget) {
          if (payload.title !== undefined) widget.title = payload.title || widget.title;
          if (payload.chart_type) widget.chart_type = payload.chart_type;
          if (payload.chart_config) widget.chart_config = payload.chart_config;
          if (payload.query_id) widget.query_id = payload.query_id;
        }
        return route.fulfill({ json: widget || payload });
      }
      const responses = {
        'GET /api/auth/me': user,
        'GET /api/setup': { fresh: false },
        'GET /api/projects': [],
        'GET /api/queries': [{ id: queryId, name: 'Advanced dataset' }],
        'GET /api/dashboards': [{
          id: dashboardId,
          name: dashboardState.name,
          description: dashboardState.description,
          widget_count: dashboardState.widgets.length,
          updated_at: dashboardState.updated_at,
        }],
        [`GET /api/dashboards/${dashboardId}`]: dashboardState,
        [`POST /api/queries/${queryId}/run`]: chartResult,
      };
      if (!(key in responses)) throw new Error('Unexpected request ' + request.url());
      return route.fulfill({ json: responses[key] });
    }
    const file = pathname === '/' ? 'dist/index.html' : 'dist' + pathname;
    if (fs.existsSync(file)) return route.fulfill({ path: file });
    return route.fulfill({ status: 404, body: 'Not found' });
  });
  await page.goto('/');
  await expect(page.locator('#account-menu-btn')).toBeVisible();
});

async function openAdvancedDashboard(page) {
  const open = page.getByRole('button', { name: 'Open dashboard Advanced charting' });
  await expect(open).toBeVisible();
  await open.click();
  await expect(page.locator('#dashboard-title')).toHaveText('Advanced charting');
}

async function waitForWidgets(page) {
  await expect(page.locator('.widget-card')).toHaveCount(7);
  await expect(page.locator('.widget-content.widget-loading')).toHaveCount(0);
  await expect(page.locator('.widget-chart-fallback, .chart-visual-empty')).toHaveCount(0);
}

async function openWidgetEditor(page, widgetId) {
  const card = page.locator(`.widget-card[data-widget-id="${widgetId}"]`);
  await card.locator('.widget-menu-btn').click();
  await card.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Widget' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('renders advanced and existing charts with accessible visuals, tools and data alternatives', async ({ page }) => {
  await openAdvancedDashboard(page);
  await waitForWidgets(page);
  const viewportName = page.viewportSize().width <= 760 ? 'mobile' : 'desktop';

  const bar = page.locator('.widget-card[data-widget-id="widget-bar"]');
  await expect(bar.locator('canvas')).toHaveAttribute('role', 'img');
  await expect(bar.locator('canvas')).toHaveAttribute(
    'aria-label',
    /Bar chart showing Revenue by Month with 3 data points\. A data table is available below\./,
  );
  await expect(bar.locator('.widget-stat-value')).toHaveText('3');
  await expect(bar.locator('details.chart-data-alternative summary'))
    .toHaveText('View chart data for Revenue by month (3 rows)');
  expect((await bar.locator('canvas').boundingBox()).width).toBeGreaterThan(80);

  const pie = page.locator('.widget-card[data-widget-id="widget-pie"]');
  await expect(pie.locator('canvas')).toHaveAttribute(
    'aria-label',
    /Pie chart showing Share by Channel with 3 data points/,
  );

  const area = page.locator('.widget-card[data-widget-id="widget-area"]');
  await expect(area.locator('canvas')).toHaveAttribute(
    'aria-label',
    /Stacked area chart showing 2 series by Month with 3 data points/,
  );
  const areaToolbar = area.locator('.chart-toolbar');
  await expect(areaToolbar).toBeVisible();
  await expect(areaToolbar.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await expect(areaToolbar.getByRole('button', { name: 'Zoom out' })).toBeVisible();
  await expect(areaToolbar.getByRole('button', { name: 'Reset zoom and pan' })).toBeVisible();
  for (const label of ['PNG', 'SVG', 'CSV', 'Fullscreen']) {
    await expect(areaToolbar.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  await expect(area.locator('details.chart-data-alternative summary'))
    .toHaveText('View chart data for Revenue vs target (3 rows)');
  await areaToolbar.getByRole('button', { name: 'Table view' }).click();
  await expect(area.locator('details.chart-data-alternative')).toHaveAttribute('open', '');
  await expect(areaToolbar.getByRole('button', { name: 'Chart view' })).toBeVisible();
  await areaToolbar.getByRole('button', { name: 'Chart view' }).click();
  await expect(areaToolbar.getByRole('button', { name: 'Table view' })).toBeVisible();

  await areaToolbar.getByRole('button', { name: 'Zoom in' }).click();
  await expect(area.locator('.chart-toolbar-status')).toHaveText(/Rows 1.3 of 3/);
  await expect(area.locator('.chart-canvas-host')).toHaveAttribute('data-zoomed', 'true');
  await areaToolbar.getByRole('button', { name: 'Reset zoom and pan' }).click();
  await expect(area.locator('.chart-toolbar-status')).toHaveText('Drag to zoom');
  await expect(area.locator('.chart-canvas-host')).toHaveAttribute('data-zoomed', 'false');

  const combo = page.locator('.widget-card[data-widget-id="widget-combo"]');
  await expect(combo.locator('canvas')).toHaveAttribute(
    'aria-label',
    /Combo \(bar \+ line\) showing 2 series by Month with 3 data points/,
  );
  await expect(combo.locator('.chart-toolbar').getByRole('button', { name: 'Zoom in' })).toBeVisible();

  const heatmap = page.locator('.widget-card[data-widget-id="widget-heatmap"]');
  const heatmapVisual = heatmap.locator('.chart-visual--heatmap');
  await expect(heatmapVisual).toBeVisible();
  await expect(heatmapVisual.locator('svg.chart-svg')).toHaveAttribute('role', 'img');
  await expect(heatmapVisual.locator('svg.chart-svg')).toHaveAttribute(
    'aria-label',
    /Heatmap showing row_label by x_label \(share\) with 3 data points/,
  );
  await expect(heatmapVisual.locator('.chart-mark--heatmap')).toHaveCount(3);
  await expect(heatmapVisual.locator('.chart-mark--heatmap').first())
    .toHaveAttribute('aria-label', 'Q1, North: 25');
  await expect(heatmapVisual.locator('.chart-mark--heatmap').first().locator('title'))
    .toHaveText('Q1 · North: 25');
  await expect(heatmap.locator('.chart-toolbar').getByRole('button', { name: 'SVG', exact: true }))
    .toBeVisible();

  const sankey = page.locator('.widget-card[data-widget-id="widget-sankey"]');
  const sankeyVisual = sankey.locator('.chart-visual--sankey');
  await expect(sankeyVisual.locator('svg.chart-svg')).toBeVisible();
  await expect(sankeyVisual.locator('.chart-mark--sankey')).toHaveCount(3);
  await expect(sankeyVisual.locator('.chart-mark--sankey').first())
    .toHaveAttribute('aria-label', 'Web to Direct: 100 pts');
  await expect(sankeyVisual.locator('.chart-mark--sankey').first().locator('title'))
    .toHaveText('Web → Direct: 100 pts');

  const gauge = page.locator('.widget-card[data-widget-id="widget-gauge"]');
  const gaugeVisual = gauge.locator('.chart-visual--gauge');
  await expect(gaugeVisual.locator('svg.chart-svg')).toBeVisible();
  const gaugeMark = gaugeVisual.locator('.chart-mark--gauge');
  await expect(gaugeMark).toHaveAttribute('aria-label', '72 pts out of 100 pts');
  await expect(gaugeMark).toContainText('72 pts');
  await expect(gaugeVisual.locator('.gauge-value-arc')).toBeAttached();

  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize().width);
  await page.screenshot({ path: `test-results/visual/lita440-advanced-charts-${viewportName}.png`, fullPage: true });
});

test('edits and persists advanced widget chart settings across the dashboard', async ({ page }) => {
  await openAdvancedDashboard(page);
  await waitForWidgets(page);

  const heatmapDialog = await openWidgetEditor(page, 'widget-heatmap');
  await expect(heatmapDialog.locator('#widget-chart-unit')).toHaveValue('');
  await expect(heatmapDialog.locator('#widget-x-col')).toHaveValue('x_label');
  await expect(heatmapDialog.locator('#widget-y-col')).toHaveValue('row_label');
  await expect(heatmapDialog.locator('#widget-value-col')).toHaveValue('share');
  await heatmapDialog.locator('#widget-chart-unit').fill('%');
  await heatmapDialog.locator('#widget-number-format').selectOption('compact');
  await heatmapDialog.locator('#widget-x-label').fill('Quarter');
  await heatmapDialog.locator('#widget-y-label').fill('Share');
  await heatmapDialog.locator('#widget-save-btn').click();
  await expect(heatmapDialog).toBeHidden();

  await expect.poll(() => updatePayloads.length).toBe(1);
  expect(updatePayloads[0].widgetId).toBe('widget-heatmap');
  expect(updatePayloads[0].payload.chart_config).toMatchObject({
    x_column: 'x_label', row_column: 'row_label', value_column: 'share',
    x_label: 'Quarter', y_label: 'Share', number_format: 'compact', unit: '%',
  });
  await waitForWidgets(page);
  const heatmapMark = page.locator('.widget-card[data-widget-id="widget-heatmap"] .chart-mark--heatmap').first();
  await expect(heatmapMark).toHaveAttribute('aria-label', 'Q1, North: 25%');
  await expect(heatmapMark.locator('title')).toHaveText('Q1 · North: 25%');

  const reheats = await openWidgetEditor(page, 'widget-heatmap');
  await expect(reheats.locator('#widget-chart-unit')).toHaveValue('%');
  await expect(reheats.locator('#widget-number-format')).toHaveValue('compact');
  await expect(reheats.locator('#widget-x-label')).toHaveValue('Quarter');
  await expect(reheats.locator('#widget-y-label')).toHaveValue('Share');
  await reheats.getByRole('button', { name: 'Cancel' }).click();
  await expect(reheats).toBeHidden();

  const areaDialog = await openWidgetEditor(page, 'widget-area');
  await expect(areaDialog.locator('#widget-chart-unit')).toHaveValue('USD');
  await expect(areaDialog.locator('#widget-number-format')).toHaveValue('compact');
  await expect(areaDialog.locator('#widget-show-legend')).toHaveValue('show');
  await expect(areaDialog.locator('#widget-legend-position-select')).toHaveValue('right');
  await expect(areaDialog.locator('#widget-show-grid')).toBeChecked();
  const extraTarget = areaDialog.locator('#widget-extra-series input[value="target"]');
  await expect(extraTarget).toBeChecked();
  await areaDialog.locator('#widget-show-legend').selectOption('');
  await areaDialog.locator('#widget-legend-position-select').selectOption('bottom');
  await areaDialog.locator('#widget-show-grid').uncheck();
  await areaDialog.locator('#widget-save-btn').click();
  await expect(areaDialog).toBeHidden();

  await expect.poll(() => updatePayloads.length).toBe(2);
  expect(updatePayloads[1].widgetId).toBe('widget-area');
  expect(updatePayloads[1].payload.chart_config).toMatchObject({
    x_column: 'month', y_column: 'revenue', y_columns: ['revenue', 'target'],
    x_label: 'Month', y_label: 'Revenue', unit: 'USD', number_format: 'compact',
    legend_position: 'bottom', show_grid: false,
  });
  expect(updatePayloads[1].payload.chart_config).not.toHaveProperty('show_legend');
  await waitForWidgets(page);
  await expect(page.locator('.widget-card[data-widget-id="widget-area"] canvas')).toHaveAttribute(
    'aria-label',
    /Stacked area chart showing 2 series by Month with 3 data points/,
  );

  const rearea = await openWidgetEditor(page, 'widget-area');
  await expect(rearea.locator('#widget-show-legend')).toHaveValue('');
  await expect(rearea.locator('#widget-legend-position-select')).toHaveValue('bottom');
  await expect(rearea.locator('#widget-show-grid')).not.toBeChecked();
  await expect(rearea.locator('#widget-chart-unit')).toHaveValue('USD');
  await expect(rearea.locator('#widget-number-format')).toHaveValue('compact');
  await rearea.getByRole('button', { name: 'Cancel' }).click();
  await expect(rearea).toBeHidden();
});

test('keeps chart layouts and editing usable across viewports and themes', async ({ page }) => {
  await openAdvancedDashboard(page);
  await waitForWidgets(page);
  const viewport = page.viewportSize();
  const viewportName = viewport.width <= 760 ? 'mobile' : 'desktop';

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  const cards = await page.locator('.widget-card').evaluateAll(elements => elements.map(element => {
    const card = element.getBoundingClientRect();
    const toolbar = element.querySelector('.chart-toolbar')?.getBoundingClientRect();
    const visual = element.querySelector('.chart-visual, canvas')?.getBoundingClientRect();
    return {
      id: element.dataset.widgetId,
      left: card.left, right: card.right, top: card.top, width: card.width,
      toolbarLeft: toolbar?.left, toolbarRight: toolbar?.right,
      visualLeft: visual?.left, visualRight: visual?.right, visualWidth: visual?.width,
    };
  }));
  for (const card of cards) {
    expect(card.left).toBeGreaterThanOrEqual(-0.5);
    expect(card.right).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(card.width).toBeGreaterThan(100);
    expect(card.toolbarLeft).toBeGreaterThanOrEqual(card.left - 0.5);
    expect(card.toolbarRight).toBeLessThanOrEqual(card.right + 0.5);
    expect(card.visualLeft).toBeGreaterThanOrEqual(card.left - 0.5);
    expect(card.visualRight).toBeLessThanOrEqual(card.right + 0.5);
    expect(card.visualWidth).toBeGreaterThan(100);
  }
  if (viewport.width <= 760) {
    for (const card of cards) expect(Math.abs(card.left - cards[0].left)).toBeLessThan(2);
    for (let index = 1; index < cards.length; index += 1) {
      expect(cards[index].top).toBeGreaterThan(cards[index - 1].top);
    }
  } else {
    const rows = new Map();
    for (const card of cards) {
      const key = Math.round(card.top);
      rows.set(key, (rows.get(key) || 0) + 1);
    }
    expect([...rows.values()].some(count => count >= 2)).toBe(true);
  }

  const dialog = await openWidgetEditor(page, 'widget-heatmap');
  const box = await dialog.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5);
  expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await expect(dialog.getByRole('button', { name: 'Save Changes' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  await page.screenshot({ path: `test-results/visual/lita440-widget-settings-${viewportName}.png`, fullPage: false });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const rect = page.locator('.chart-visual--heatmap svg.chart-svg > rect').first();
  const token = () => page.evaluate(() => getComputedStyle(document.documentElement)
    .getPropertyValue('--chart-surface').trim());
  await expect.poll(() => rect.getAttribute('fill')).toBe(await token());
  await expect.poll(token).toMatch(/^#(?:ffffff|fff)$/);

  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(token).toBe('#151b28');
  await expect.poll(() => rect.getAttribute('fill')).toBe('#151b28');
  expect(await page.evaluate(() => localStorage.getItem('litabase:theme'))).toBe('dark');
  await expect(page.locator('.chart-visual--heatmap svg.chart-svg')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  await page.screenshot({ path: `test-results/visual/lita440-advanced-charts-dark-${viewportName}.png`, fullPage: true });

  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(() => rect.getAttribute('fill')).toMatch(/^#(?:ffffff|fff)$/);
});
