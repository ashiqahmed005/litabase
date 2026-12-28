import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const user = { id: 1, name: 'Alex Rivera', email: 'alex@example.test', role: 'admin' };
const dashboard = {
  id: 1,
  name: 'Revenue',
  description: 'Monthly sales by region',
  widget_count: 2,
  updated_at: '2026-01-10T12:00:00Z',
  published: false,
  publication_stale: false,
  source_names: ['orders'],
  created_by_name: 'Alex Rivera',
};
const dashboardDetail = {
  id: 1,
  name: 'Revenue',
  widgets: [
    {
      id: 'widget-chart',
      title: 'Revenue by region',
      query_id: 'query-1',
      chart_type: 'bar',
      chart_config: {
        x_column: 'region',
        y_column: 'revenue',
        x_label: 'Sales region',
        y_label: 'Revenue',
        number_format: 'compact',
      },
      layout: { size: 'lg', cols: 12 },
    },
    {
      id: 'widget-table',
      title: 'Orders',
      query_id: 'query-2',
      chart_type: 'table',
      chart_config: {},
      layout: { size: 'lg', cols: 12 },
    },
  ],
};
const chartResult = {
  columns: ['region', 'revenue', 'internal_note'],
  rows: [
    ['North', 1250, 'internal'],
    ['South', 980, 'internal'],
    ['East', 2100, 'internal'],
  ],
  rowCount: 3,
};
const tableResult = {
  columns: ['order_id', 'region', 'amount'],
  rows: [
    [1, 'North', 1250],
    [2, 'South', 980],
    [3, 'North', 420],
    [4, 'East', 2100],
  ],
  rowCount: 4,
};
const responses = {
  'GET /api/auth/me': user,
  'GET /api/setup': { fresh: false },
  'GET /api/projects': [],
  'GET /api/dashboards': [dashboard],
  'GET /api/dashboards/1': dashboardDetail,
  'GET /api/queries': [],
  'POST /api/queries/query-1/run': chartResult,
  'POST /api/queries/query-2/run': tableResult,
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('litabase_token')) localStorage.setItem('litabase_token', 'visual-test');
    if (!localStorage.getItem('litabase:theme')) localStorage.setItem('litabase:theme', 'light');
  });
  await page.route('**/*', route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== 'http://litabase.test') return route.abort();
    if (pathname.startsWith('/api/')) {
      const json = responses[request.method() + ' ' + pathname];
      if (!json) throw new Error('Unexpected request ' + request.url());
      return route.fulfill({ json });
    }
    const file = pathname === '/' ? 'dist/index.html' : 'dist' + pathname;
    if (fs.existsSync(file)) return route.fulfill({ path: file });
    return route.fulfill({ status: 404, body: 'Not found' });
  });
  await page.goto('/');
  await expect(page.locator('#account-menu-btn')).toBeVisible();
});

async function openPage(page, name) {
  if (page.viewportSize().width <= 760) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name, exact: true }).click();
}

test('exposes flat navigation and account actions through the menu', async ({ page }) => {
  const labels = await page.locator('#sidebar .nav-item:not(.hidden) .nav-label').allTextContents();
  expect(labels).toEqual(['Dashboards', 'Explore', 'Library', 'Data', 'Automations', 'Agents', 'Settings']);
  await expect(page.locator('#sidebar .nav-group-label')).toHaveCount(0);

  const trigger = page.locator('#account-menu-btn');
  const popover = page.locator('#account-menu-popover');
  await expect(trigger).toContainText('Alex Rivera');
  await expect(page.locator('#user-avatar')).toHaveText('AR');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await expect(popover).toBeHidden();

  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(popover).toBeVisible();
  await expect(page.locator('#account-full-name')).toHaveText('Alex Rivera');
  await expect(page.locator('#account-role')).toHaveText('Admin');
  const signOut = page.getByRole('menuitem', { name: 'Sign out' });
  await expect(signOut).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.locator('.dashboard-home-title').click();
  await expect(popover).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('dashboard home filters dashboards, reports no matches and clears search', async ({ page }) => {
  const search = page.getByRole('searchbox', { name: 'Search dashboards' });
  const noMatches = page.locator('.dashboard-list-empty');
  await expect(search).toBeVisible();
  await search.fill('revenue');
  await expect(page.locator('.dashboard-row')).toHaveCount(1);
  await expect(noMatches).toBeHidden();

  await search.fill('missing');
  await expect(page.locator('.dashboard-row')).toHaveCount(0);
  await expect(noMatches).toBeVisible();
  await expect(noMatches).toHaveText('No dashboards match “missing”.');

  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(page.locator('.dashboard-row')).toHaveCount(1);
  await expect(noMatches).toBeHidden();
});

test('hydrates authored SVG icons across the shell', async ({ page }) => {
  await expect(page.locator('.header-logo svg[data-icon="logo"]')).toBeVisible();
  await expect(page.locator('#sidebar-toggle svg[data-icon="menu"]')).toBeVisible();
  await expect(page.locator('#modal-close-btn svg[data-icon="close"]')).toBeAttached();
  await expect(page.locator('#sidebar .nav-icon svg[data-icon]')).toHaveCount(7);
  await expect(page.locator('[data-theme-toggle] svg[data-icon="moon"]')).toBeVisible();
});

test('toggles, announces and persists the light/dark theme', async ({ page }) => {
  const toggle = page.locator('[data-theme-toggle]');
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle).toHaveAttribute('aria-label', 'Switch to dark theme');

  await toggle.click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#12181c');
  await expect(toggle.locator('svg[data-icon="sun"]')).toBeAttached();
  expect(await page.evaluate(() => localStorage.getItem('litabase:theme'))).toBe('dark');

  await page.reload();
  await expect(page.locator('#account-menu-btn')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toHaveAttribute('aria-label', 'Switch to light theme');
});

test('renders accessible chart alternatives and filters dashboard tables', async ({ page }) => {
  await page.getByRole('button', { name: 'Open dashboard Revenue' }).click();
  await expect(page.locator('#dashboard-title')).toHaveText('Revenue');

  const chartCard = page.locator('.widget-card--bar');
  await expect(chartCard.locator('canvas')).toHaveAttribute('role', 'img');
  await expect(chartCard.locator('canvas')).toHaveAttribute(
    'aria-label',
    /Bar chart showing Revenue by Sales region with 3 data points/,
  );
  const alternative = chartCard.locator('details.chart-data-alternative');
  await expect(alternative.locator('summary')).toHaveText('View chart data for Revenue by region (3 rows)');
  await alternative.locator('summary').click();
  await expect(alternative.locator('tbody tr')).toHaveCount(3);
  await expect(alternative).toContainText('North');
  await expect(alternative).not.toContainText('internal');

  const tableCard = page.locator('.widget-card--table');
  await expect(tableCard.locator('.table-row-count')).toHaveText('Showing 1-4 of 4 rows');
  await tableCard.locator('.table-filter-input').fill('North');
  await expect(tableCard.locator('.table-row-count')).toHaveText('Showing 1-2 of 2 rows');
  await expect(tableCard.locator('tbody tr')).toHaveCount(2);
  await expect(tableCard.locator('tbody')).toContainText('North');
});

test('shows authored SVG empty-state icons on list pages', async ({ page }) => {
  await openPage(page, 'Library');
  await expect(page.locator('#queries-list .empty-icon svg[data-icon="query"]')).toBeVisible();
  await expect(page.locator('#queries-list .empty-state p')).toHaveText('No saved queries yet.');
});

test('keeps mobile navigation dialog behavior and focus return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.locator('#account-menu-btn')).toBeVisible();

  const toggle = page.locator('#sidebar-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();

  await expect(page.locator('#sidebar')).toHaveAttribute('role', 'dialog');
  await expect(page.locator('#sidebar')).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#sidebar-close')).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  const headerBox = await page.locator('#header').boundingBox();
  const sidebarBox = await page.locator('#sidebar').boundingBox();
  expect(sidebarBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
  const closeBox = await page.locator('#sidebar-close').boundingBox();
  expect(await page.evaluate(({ x, y }) => (
    document.elementFromPoint(x, y)?.closest('#sidebar-close') !== null
  ), {
    x: closeBox.x + closeBox.width / 2,
    y: closeBox.y + closeBox.height / 2,
  })).toBe(true);

  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
