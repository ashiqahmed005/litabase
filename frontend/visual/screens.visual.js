import { test, expect } from '@playwright/test';

const user = { id: 1, name: 'Alex Rivera', role: 'admin', email: 'alex@example.test' };
const connectionId = '123e4567-e89b-42d3-a456-426614174000';
const responses = {
  'POST /api/auth/login': { token: 'visual-test', user },
  'GET /api/setup': { fresh: false },
  'GET /api/projects': [],
  'GET /api/connections': [
    { id: connectionId, name: 'Warehouse', type: 'postgres', host: 'db.example.test' },
  ],
  [`GET /api/connections/${connectionId}/tables`]: {
    tables: [
      { schema: 'sales', name: 'orders', type: 'table' },
      { schema: 'sales', name: 'line_items', type: 'table' },
      { schema: 'sales', name: 'products', type: 'table' },
      { schema: 'sales', name: 'broken', type: 'table' },
    ],
  },
  [`GET /api/connections/${connectionId}/schema`]: {
    tables: [{
      schema: 'sales', name: 'orders', type: 'table', columns: [
        { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
        { name: 'amount', data_type: 'numeric', normalized_type: 'number', nullable: true, is_primary_key: false },
        { name: 'sum_amount', data_type: 'numeric', normalized_type: 'number', nullable: true, is_primary_key: false },
      ],
    }],
  },
  [`GET /api/connections/${connectionId}/columns`]: {
    schema: 'sales', table: 'orders', columns: [
      { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
      { name: 'amount', data_type: 'numeric', normalized_type: 'number', nullable: true, is_primary_key: false },
      { name: 'sum_amount', data_type: 'numeric', normalized_type: 'number', nullable: true, is_primary_key: false },
    ],
  },
  'GET /api/queries': [
    { id: 'query-1', name: 'Monthly revenue', connection_name: 'Warehouse', updated_at: '2026-01-11T12:00:00Z' },
  ],
  'GET /api/schedules': [
    {
      id: 'schedule-1', name: 'Monday revenue report', dashboard_name: 'Revenue',
      cron_expression: '0 9 * * 1', recipients: ['alex@example.test'], is_active: true,
    },
  ],
  'GET /api/dashboards/1': {
    id: 1, name: 'Revenue', widgets: [
      { id: 'widget-1', title: 'Revenue by region', query_id: 'query-1', chart_type: 'table', chart_config: {} },
    ],
  },
  'GET /api/health/ready': { status: 'ready', checks: { metadata: 'ok' } },
  'GET /api/admin': {
    accounts: [
      { id: 1, name: 'Alex Rivera', email: 'alex@example.test', role: 'admin', suspended: false },
      { id: 2, name: 'Jamie Chen', email: 'jamie@example.test', role: 'editor', suspended: false },
    ],
    invites: [], resources: [], grants: [], events: [],
  },
  'GET /api/alerts': [
    {
      id: 'alert-1', name: 'Revenue floor', query_name: 'Monthly revenue',
      column_name: 'revenue', operator: 'lt', threshold: '100',
      cron_expression: '0 * * * *', is_active: true, last_evaluated_at: null,
    },
  ],
  [`POST /api/connections/${connectionId}/preview`]: {
    schema: 'sales', table: 'orders', columns: ['order_id', 'amount'], rows: [[1, 1250]],
    rowCount: 1, rowLimit: 100, truncated: false,
  },
  'POST /api/queries/run': { columns: ['one'], rows: [[1]], rowCount: 1 },
  'POST /api/queries/query-1/run': {
    columns: ['region', 'revenue'], rows: [['North', 1250], ['South', 980]], rowCount: 2,
  },
  'GET /api/dashboards': [
    {
      id: 1, name: 'Revenue', description: 'Monthly sales by region', widget_count: 4,
      updated_at: '2026-01-10T12:00:00Z', published: true, publication_stale: false,
      source_names: ['orders'], created_by_name: 'Alex Rivera',
    },
    {
      id: 2, name: 'Retention', description: 'Returning customers', widget_count: 1,
      updated_at: '2026-01-11T12:00:00Z', published: false, publication_stale: false,
      source_names: ['customers'], created_by_name: 'Maya Chen',
    },
  ],
};

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-12T12:00:00Z'));
  // Serve the production bundle directly, without a backend or a listening port.
  await page.route('**/*', route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== 'http://litabase.test') return route.abort();
    if (pathname === '/') return route.fulfill({ path: 'dist/index.html' });
    if (pathname === '/js/theme-init.js') return route.fulfill({ path: 'dist/js/theme-init.js' });
    if (pathname.startsWith('/assets/')) return route.fulfill({ path: 'dist' + pathname });
    if (pathname.startsWith('/fonts/')) return route.fulfill({ path: 'dist' + pathname });
    let json = responses[request.method() + ' ' + pathname];
    if (request.method() === 'GET' && pathname === `/api/connections/${connectionId}/columns`
      && new URL(request.url()).searchParams.get('table') === 'line_items') {
      json = { schema: 'sales', table: 'line_items', columns: [
        { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: false },
        { name: 'sku', data_type: 'text', normalized_type: 'string', nullable: false, is_primary_key: false },
        { name: 'price', data_type: 'numeric', normalized_type: 'number', nullable: false, is_primary_key: false },
        { name: 'amount', data_type: 'numeric', normalized_type: 'number', nullable: false, is_primary_key: false },
      ] };
    }
    if (request.method() === 'GET' && pathname === `/api/connections/${connectionId}/columns`
      && new URL(request.url()).searchParams.get('table') === 'products') {
      json = { schema: 'sales', table: 'products', columns: [
        { name: 'product_id', data_type: 'integer', nullable: false, is_primary_key: true },
        { name: 'title', data_type: 'text', nullable: false, is_primary_key: false },
      ] };
    }
    if (request.method() === 'GET' && pathname === `/api/connections/${connectionId}/columns`
      && new URL(request.url()).searchParams.get('table') === 'broken') {
      return route.fulfill({ status: 500, json: { error: 'Could not load joined table columns.' } });
    }
    if (request.method() === 'POST' && pathname === '/api/queries') {
      return route.fulfill({ json: { id: 'calculated-query', ...request.postDataJSON() } });
    }
    if (!json) throw new Error('Unexpected request ' + request.url());
    return route.fulfill({ json });
  });
  await page.goto('/');
});

async function signIn(page) {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();
}

async function openBuilder(page) {
  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  await page.getByRole('button', { name: 'Query builder', exact: true }).click();
}

async function openAlerts(page) {
  await page.getByRole('button', { name: 'Automations', exact: true }).click();
  await page.getByRole('button', { name: 'Threshold alerts', exact: true }).click();
}

test('accessibility: sidebar state, hidden navigation focus and mobile close paths', async ({ page }) => {
  await signIn(page);
  const toggle = page.locator('#sidebar-toggle');
  const sidebar = page.locator('#sidebar');
  const closeButton = page.getByRole('button', { name: 'Close navigation' });
  const header = page.locator('#header');
  const mainContent = page.locator('.main-content');
  const firstNavItem = closeButton;
  const lastNavItem = page.locator('#sidebar .nav-item:not(.hidden)').last();
  await expect(toggle).toHaveAttribute('aria-controls', 'sidebar');
  await expect(page.getByRole('main')).toHaveCount(1);

  if (page.viewportSize().width <= 760) {
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sidebar).toHaveJSProperty('inert', true);
    await expect(header).toHaveJSProperty('inert', false);
    await expect(mainContent).toHaveJSProperty('inert', false);
    await toggle.focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement.closest('#sidebar'))).toBeNull();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(sidebar).toHaveJSProperty('inert', false);
    await expect(sidebar).toHaveAttribute('role', 'dialog');
    await expect(sidebar).toHaveAttribute('aria-modal', 'true');
    await expect(closeButton).toBeVisible();
    await expect(header).toHaveJSProperty('inert', true);
    await expect(mainContent).toHaveJSProperty('inert', true);
    await expect(header).toHaveAttribute('aria-hidden', 'true');
    await expect(mainContent).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByRole('main')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Toggle navigation' })).toHaveCount(0);
    await expect(firstNavItem).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(lastNavItem).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(firstNavItem).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement.closest('#sidebar'))).not.toBeNull();
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await expect(sidebar).toHaveJSProperty('inert', true);
    await expect(header).toHaveJSProperty('inert', false);
    await expect(mainContent).toHaveJSProperty('inert', false);
    await expect(header).not.toHaveAttribute('aria-hidden', 'true');
    await expect(mainContent).not.toHaveAttribute('aria-hidden', 'true');
    await expect(sidebar).not.toHaveAttribute('aria-modal', 'true');
    await expect(page.getByRole('main')).toHaveCount(1);

    await toggle.click();
    await page.locator('#sidebar-backdrop').click({ position: { x: 350, y: 120 } });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await expect(sidebar).toHaveJSProperty('inert', true);
    await expect(header).toHaveJSProperty('inert', false);
    await expect(mainContent).toHaveJSProperty('inert', false);

    await toggle.click();
    await page.getByRole('button', { name: 'Explore', exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await expect(sidebar).toHaveJSProperty('inert', true);
    await expect(header).toHaveJSProperty('inert', false);
    await expect(mainContent).toHaveJSProperty('inert', false);

    await toggle.click();
    await expect(closeButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(toggle).toBeFocused();
    await expect(sidebar).toHaveJSProperty('inert', true);

    await toggle.click();
    await expect(closeButton).toBeFocused();
    await closeButton.tap();
    await expect(toggle).toBeFocused();
    await expect(sidebar).toHaveJSProperty('inert', true);

    await toggle.click();
    await expect(closeButton).toBeFocused();
    await page.setViewportSize({ width: 800, height: 900 });
    await expect(closeButton).toBeHidden();
    await expect(toggle).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(toggle).toBeFocused();
    await expect(sidebar).toHaveJSProperty('inert', true);
  } else {
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(sidebar).toHaveJSProperty('inert', false);
    await expect(closeButton).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sidebar).toHaveJSProperty('inert', true);
    await toggle.click();
    await expect(sidebar).toHaveJSProperty('inert', false);
  }

  await toggle.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  expect(await toggle.evaluate(el => getComputedStyle(el).outlineWidth)).toBe('2px');
});

test('accessibility: dashboard and query builder fit tablet width', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await signIn(page);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(768);

  await openBuilder(page);
  await expect(page.locator('#builder-table')).toBeEnabled();
  await page.locator('#builder-connection').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#builder-table')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
});

test('accessibility: dashboard cards open with keyboard activation', async ({ page }) => {
  await signIn(page);
  const dashboard = page.getByRole('button', { name: 'Open dashboard Revenue' });
  await expect(dashboard).toHaveAttribute('aria-describedby', /dashboard-1-description dashboard-1-metadata/);
  await expect(page.locator('#dashboard-1-description')).toHaveText('Monthly sales by region');
  await expect(page.locator('#dashboard-1-metadata')).toContainText('4 widgets');
  await dashboard.focus();
  await expect(dashboard).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#dashboard-title')).toHaveText('Revenue');
  await expect(page.getByText('Revenue by region', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize().width);
});

test('accessibility: dashboard card padding activates its button', async ({ page }) => {
  await signIn(page);
  const card = page.locator('.dashboard-row').filter({ hasText: 'Revenue' }).first();
  const bounds = await card.boundingBox();
  await page.mouse.click(bounds.x + 5, bounds.y + 5);
  await expect(page.locator('#dashboard-title')).toHaveText('Revenue');
});

test('dashboard home searches and sorts dashboard rows', async ({ page }) => {
  await signIn(page);
  const search = page.getByRole('searchbox', { name: 'Search dashboards' });
  const sort = page.getByRole('combobox', { name: 'Sort dashboards' });
  const titles = page.locator('.dashboard-row .card-title');

  await expect(titles).toHaveText(['Retention', 'Revenue']);
  await expect(sort).toHaveValue('recent');
  await sort.selectOption('name');
  await expect(sort).toHaveValue('name');
  await search.fill('monthly sales');
  await expect(titles).toHaveText(['Revenue']);
  await expect(page.locator('.dashboard-list-empty')).toBeHidden();
  await search.fill('no such dashboard');
  await expect(titles).toHaveCount(0);
  await expect(page.locator('.dashboard-list-empty')).toHaveText('No dashboards match “no such dashboard”.');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(titles).toHaveText(['Retention', 'Revenue']);
});

test('accessibility: admin access dialog is named and returns focus to its opener', async ({ page }) => {
  await signIn(page);
  const toggle = page.getByRole('button', { name: 'Toggle navigation' });
  if (page.viewportSize().width <= 760) await toggle.click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();

  const accessButton = page.locator('.admin-row').filter({ hasText: 'Jamie Chen' })
    .getByRole('button', { name: 'Access' });
  await accessButton.click();
  const dialog = page.getByRole('dialog', { name: 'Access for jamie@example.test' });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.getElementById('modal').contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(accessButton).toBeFocused();
});

async function capture(page, name) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  await expect(page).toHaveScreenshot(name + '.png', { animations: 'disabled', fullPage: true });
}

test('login', async ({ page }) => {
  await expect(page.locator('#login-email')).toBeVisible();
  await capture(page, 'login');
});

test('registration', async ({ page }) => {
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.locator('#reg-code')).toBeVisible();
  await capture(page, 'registration');
});

test('dashboard list after login', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();
  await capture(page, 'dashboards');
  await page.getByRole('button', { name: 'Add data source' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Start with')).toHaveValue('sample');
  await capture(page, 'project-setup');
});

test('threshold alerts page renders saved alert details', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await openAlerts(page);
  await expect(page.getByText('Revenue floor')).toBeVisible();
  await expect(page.getByText(/Monthly revenue · revenue < 100/)).toBeVisible();
  await capture(page, 'threshold-alerts');
});

test('authorized schema browser shows table columns', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByText('Warehouse')).toBeVisible();
  await page.getByRole('button', { name: 'Browse tables', exact: true }).click();
  await expect(page.getByText('sales.orders')).toBeVisible();
  await page.getByRole('button', { name: 'Preview sales.orders' }).click();
  await page.getByRole('tab', { name: 'Columns' }).click();
  const columnsPanel = page.getByRole('tabpanel', { name: 'Columns' });
  await expect(columnsPanel.getByText('order_id')).toBeVisible();
  await expect(columnsPanel.getByText('Primary key')).toBeVisible();
  await capture(page, 'schema-browser');
});

test('SQL editor autocompletes authorized tables and columns', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  const editor = page.locator('#sql-editor .cm-content');
  await expect(editor).toBeVisible();
  await expect(page.locator('#connection-select')).toHaveValue(connectionId);

  await editor.fill('SELECT * FROM ');
  await editor.press('Control+Space');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('orders');

  await editor.fill('SELECT o. FROM sales.orders o');
  await editor.press('Control+Home');
  for (let index = 0; index < 'SELECT o.'.length; index++) await editor.press('ArrowRight');
  await editor.press('Control+Space');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('order_id');
});

test('SQL editor shows a query result and export controls', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  const editor = page.locator('#sql-editor .cm-content');
  await editor.fill('SELECT 1 AS one;');
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(page.locator('#results-count')).toContainText('1 row');
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await capture(page, 'sql-editor-results');
});

test('dashboard detail renders its widget data', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  await page.getByRole('button', { name: 'Open dashboard Revenue' }).click();
  await expect(page.locator('#dashboard-title')).toHaveText('Revenue');
  await expect(page.getByText('Revenue by region', { exact: true })).toBeVisible();
  await expect(page.getByText('North')).toBeVisible();
  await capture(page, 'dashboard-detail');
});

test('saved queries list renders saved query actions', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page.getByText('Monthly revenue')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open in editor' })).toBeVisible();
  await capture(page, 'saved-queries');
});

test('query builder renders source metadata and generated SQL', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await openBuilder(page);
  await page.locator('#builder-table').selectOption({ label: 'sales.orders' });
  await expect(page.locator('.builder-card').filter({ hasText: '3 · Columns' })
    .getByText('order_id', { exact: true })).toBeVisible();
  await expect(page.locator('.builder-sql')).toContainText('FROM "sales"."orders"');
  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'sales.line_items' });
  await expect(page.locator('.builder-sql')).toContainText('INNER JOIN "sales"."line_items" AS "joined"');
  await expect(page.locator('.builder-sql')).toContainText('ON "base"."order_id" = "joined"."order_id"');
  const filtersCard = page.locator('.builder-card').filter({ hasText: '4 · Filters' });
  const sortCard = page.locator('.builder-card').filter({ hasText: '6 · Sort & Limit' });
  const groupCard = page.locator('.builder-card').filter({ hasText: 'Group & Aggregate' });
  await expect(filtersCard.locator('.builder-row')).toHaveCount(0);
  await expect(sortCard.locator('.builder-row')).toHaveCount(0);
  await filtersCard.getByRole('button', { name: '+ Add filter' }).click();
  await expect(filtersCard.locator('.builder-row')).toHaveCount(1);
  await expect(filtersCard.locator('.builder-row select').first()).toHaveValue('base:order_id');
  await sortCard.getByRole('button', { name: '+ Add sort' }).click();
  await expect(sortCard.locator('.builder-row')).toHaveCount(1);
  await sortCard.getByRole('button', { name: 'Remove sort' }).click();
  await expect(sortCard.locator('.builder-row')).toHaveCount(0);

  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const countAggregate = groupCard.locator('.builder-rows').first().locator('.builder-row').first();
  await countAggregate.locator('select').nth(1).selectOption('*');
  await groupCard.getByRole('button', { name: '+ Add HAVING filter' }).click();
  await page.getByRole('textbox', { name: 'HAVING value' }).fill('2');
  await expect(page.locator('.builder-sql')).toContainText('HAVING COUNT(*) > 2');
  await capture(page, 'query-builder');

  await filtersCard.getByRole('button', { name: '+ Add filter' }).click();
  const addedFilter = filtersCard.locator('.builder-row').nth(1);
  await expect(addedFilter.locator('select').first()).toHaveValue('base:order_id');
  await addedFilter.getByRole('button', { name: 'Remove filter' }).click();

  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const secondAggregate = groupCard.locator('.builder-rows').first().locator('.builder-row').nth(1);
  await secondAggregate.locator('select').first().selectOption('SUM');
  await expect(secondAggregate.locator('select').nth(1)).toHaveValue('base:order_id');
  await secondAggregate.locator('select').nth(1).selectOption('base:amount');
  await expect(groupCard.getByRole('combobox', { name: 'HAVING aggregate' }).locator('option')).toHaveCount(2);

  await page.locator('.builder-card').filter({ hasText: '3 · Columns' })
    .getByRole('checkbox', { name: 'line_items.sku' }).check();
  await expect(page.locator('.builder-sql')).toContainText('"joined"."sku"');
  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'sales.products' });
  await expect(page.locator('.builder-sql')).toContainText('JOIN "sales"."products"');
  await expect(page.locator('.builder-sql')).not.toContainText('"joined"."sku"');
  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'sales.broken' });
  await expect(page.getByRole('combobox', { name: 'Join table' })).toHaveValue('1');

  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'Choose a table' });
  await expect(page.locator('.builder-sql')).not.toContainText('JOIN');
  await expect(page.locator('.builder-sql')).not.toContainText('"base".');
  await expect(groupCard.locator('.builder-rows').first().locator('.builder-row')).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'HAVING value' })).toHaveValue('2');
});

test('query builder keeps HAVING and aggregate sorts attached through edits and join changes', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();
  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await openBuilder(page);
  await page.locator('#builder-table').selectOption({ label: 'sales.orders' });

  const groupCard = page.locator('.builder-card').filter({ hasText: 'Group & Aggregate' });
  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const aggregates = groupCard.locator('.builder-rows').first();
  const firstAggregate = aggregates.locator('.builder-row').first();
  await firstAggregate.locator('select').first().selectOption('SUM');
  await firstAggregate.locator('select').nth(1).selectOption('amount');
  await groupCard.getByRole('button', { name: '+ Add HAVING filter' }).click();
  const having = groupCard.locator('.builder-rows').nth(1).locator('.builder-row').first();
  await having.locator('select').first().selectOption('SUM::amount');
  await having.getByRole('textbox', { name: 'HAVING value' }).fill('100');

  const sortCard = page.locator('.builder-card').filter({ hasText: '6 · Sort & Limit' });
  await sortCard.getByRole('button', { name: '+ Add sort' }).click();
  const sortRows = sortCard.locator('.builder-row');
  const aggregateSort = sortRows.first();
  await aggregateSort.locator('select').first().selectOption('sum_amount');
  await aggregateSort.locator('select').nth(1).selectOption('desc');

  await firstAggregate.locator('select').first().selectOption('AVG');
  await expect(page.locator('.builder-sql')).toContainText('HAVING AVG("amount") > 100');
  await expect(page.locator('.builder-sql')).toContainText('"avg_amount" DESC');
  await firstAggregate.locator('select').first().selectOption('SUM');
  await expect(page.locator('.builder-sql')).toContainText('HAVING SUM("amount") > 100');
  await expect(page.locator('.builder-sql')).toContainText('"sum_amount" DESC');

  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'sales.line_items' });
  await expect(page.locator('.builder-sql')).toContainText('"sum_amount" DESC');
  await expect(page.locator('.builder-sql')).not.toContainText('ORDER BY "base"."sum_amount"');

  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const joinedAggregate = aggregates.locator('.builder-row').last();
  await joinedAggregate.locator('select').first().selectOption('SUM');
  await joinedAggregate.locator('select').nth(1).selectOption('joined:price');
  await page.locator('.builder-card').filter({ hasText: '6 · Sort & Limit' })
    .getByRole('button', { name: '+ Add sort' }).click();
  const joinedSort = sortRows.last();
  await joinedSort.locator('select').first().selectOption('sum_price');
  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'sales.products' });
  await expect(page.locator('.builder-sql')).not.toContainText('sum_price');
});

test('query builder uses final and unique aggregate aliases for sorts', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();
  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await openBuilder(page);
  await page.locator('#builder-table').selectOption({ label: 'sales.orders' });
  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'sales.line_items' });

  const groupCard = page.locator('.builder-card').filter({ hasText: 'Group & Aggregate' });
  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const aggregateRows = groupCard.locator('.builder-rows').first();
  const firstAggregate = aggregateRows.locator('.builder-row').first();
  await firstAggregate.locator('select').nth(1).selectOption('*');
  const sortCard = page.locator('.builder-card').filter({ hasText: '6 · Sort & Limit' });
  const sortRows = sortCard.locator('.builder-row');
  await sortCard.getByRole('button', { name: '+ Add sort' }).click();
  await sortRows.last().locator('select').first().selectOption('count_all');
  await firstAggregate.locator('select').first().selectOption('SUM');
  await expect(page.locator('.builder-sql')).toContainText('SUM("base"."order_id") AS "sum_order_id"');
  await expect(page.locator('.builder-sql')).toContainText('"sum_order_id" ASC');
  await expect(page.locator('.builder-sql')).not.toContainText('"base"."sum_all"');

  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const baseSum = aggregateRows.locator('.builder-row').nth(1);
  await baseSum.locator('select').first().selectOption('SUM');
  await baseSum.locator('select').nth(1).selectOption('base:amount');
  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const joinedSum = aggregateRows.locator('.builder-row').nth(2);
  await joinedSum.locator('select').first().selectOption('SUM');
  await joinedSum.locator('select').nth(1).selectOption('joined:amount');

  await sortCard.getByRole('button', { name: '+ Add sort' }).click();
  await sortRows.last().locator('select').first().selectOption({ label: '↩ sum_amount' });
  await sortCard.getByRole('button', { name: '+ Add sort' }).click();
  await sortRows.last().locator('select').first().selectOption({ label: '↩ sum_amount_x' });
  await joinedSum.locator('select').first().selectOption('AVG');
  await expect(page.locator('.builder-sql')).toContainText('"sum_amount" ASC');
  await expect(page.locator('.builder-sql')).toContainText('"avg_amount" ASC');

  await page.getByRole('combobox', { name: 'Join table' }).selectOption({ label: 'sales.products' });
  await expect(page.locator('.builder-sql')).toContainText('"sum_amount" ASC');
  await expect(page.locator('.builder-sql')).not.toContainText('"base"."sum_amount"');
  await expect(page.locator('.builder-sql')).not.toContainText('avg_amount');
});

test('query builder creates validated calculated metrics over aggregate results', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();
  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await openBuilder(page);
  await page.locator('#builder-table').selectOption({ label: 'sales.orders' });

  const groupCard = page.locator('.builder-card').filter({ hasText: 'Group & Aggregate' });
  const aggregates = groupCard.locator('.builder-rows').first();
  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  await aggregates.locator('.builder-row').first().locator('select').nth(1).selectOption('*');
  await groupCard.getByRole('button', { name: '+ Add aggregate' }).click();
  const sumAggregate = aggregates.locator('.builder-row').last();
  await sumAggregate.locator('select').first().selectOption('SUM');
  await sumAggregate.locator('select').nth(1).selectOption('amount');

  await groupCard.getByRole('button', { name: '+ Add calculated metric' }).click();
  const metric = groupCard.locator('.builder-metric-row').first();
  await metric.getByRole('textbox', { name: 'Calculated metric name' }).fill('completion_rate');
  const formula = metric.getByRole('textbox', { name: 'Calculated metric formula' });
  await formula.fill('agg_2 / agg_1');
  await expect(page.locator('.builder-sql')).toContainText('CASE WHEN (COUNT(*)) = 0 THEN NULL');
  await expect(page.locator('.builder-sql')).toContainText('AS "completion_rate"');

  const sortCard = page.locator('.builder-card').filter({ hasText: '6 · Sort & Limit' });
  await sortCard.getByRole('button', { name: '+ Add sort' }).click();
  await sortCard.locator('.builder-row').last().locator('select').first().selectOption('completion_rate');
  await expect(page.locator('.builder-sql')).toContainText('"completion_rate" ASC');

  await formula.fill('agg_2; DROP TABLE orders');
  await expect(page.getByRole('alert')).toContainText('Use aggregate references');
  await expect(page.locator('#builder-run-btn')).toBeDisabled();
  await expect(page.locator('#builder-copy-btn')).toBeDisabled();
  await formula.fill('agg_2 / agg_1');
  await expect(page.locator('#builder-run-btn')).toBeEnabled();

  await page.locator('#builder-run-btn').click();
  await expect(page.locator('#sql-editor')).toContainText('AS "completion_rate"');
  const savedQueryRequest = page.waitForRequest(request =>
    request.method() === 'POST' && new URL(request.url()).pathname === '/api/queries');
  await page.locator('#save-query-btn').click();
  await page.locator('#save-query-name').fill('Order completion rate');
  await page.locator('#save-query-confirm-btn').click();
  const savedQueryPayload = (await savedQueryRequest).postDataJSON();
  expect(savedQueryPayload.name).toBe('Order completion rate');
  expect(savedQueryPayload.sql_text).toContain('AS "completion_rate"');
});

test('schedules page renders delivery details', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Automations', exact: true }).click();
  await expect(page.getByText('Monday revenue report')).toBeVisible();
  await expect(page.getByText(/Recipients: alex@example.test/)).toBeVisible();
  await capture(page, 'schedules');
});

test('administration renders member and role controls', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByText('Jamie Chen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite member' })).toBeVisible();
  const tabs = page.locator('#admin-tabs');
  const tabLabels = ['Members', 'Project access', 'Invitations', 'Embeds', 'Audit log', 'System diagnostics'];
  await expect(tabs.locator('button')).toHaveCount(tabLabels.length);
  for (const label of tabLabels) await expect(tabs.getByRole('button', { name:label, exact:true })).toBeVisible();
  const tabLayout = await tabs.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const buttons = [...element.querySelectorAll('button')].map(button => {
      const rect = button.getBoundingClientRect();
      return { left:rect.left, right:rect.right, top:rect.top };
    });
    return {
      scrollWidth:element.scrollWidth,
      clientWidth:element.clientWidth,
      buttonsInside:buttons.every(button => button.left >= bounds.left && button.right <= bounds.right),
      rows:new Set(buttons.map(button => Math.round(button.top))).size,
    };
  });
  expect(tabLayout.scrollWidth).toBeLessThanOrEqual(tabLayout.clientWidth);
  expect(tabLayout.buttonsInside).toBe(true);
  if (page.viewportSize().width <= 600) expect(tabLayout.rows).toBeGreaterThan(1);
  else expect(tabLayout.rows).toBe(1);
  await capture(page, 'administration');
});

test('SQL autocomplete handles a large schema with one metadata request', async ({ page }) => {
  let schemaRequests = 0;
  const tables = Array.from({ length: 160 }, (_, index) => ({
    schema: 'sales', name: `orders_${index}`, type: 'table', columns: [{ name: `order_id_${index}` }],
  }));
  await page.route(`**/api/connections/${connectionId}/schema`, async route => {
    schemaRequests++;
    await route.fulfill({ json: { tables } });
  });
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  const editor = page.locator('#sql-editor .cm-content');
  await expect(editor).toBeVisible();
  await editor.fill('SELECT * FROM ');
  await editor.press('Control+Space');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('orders_159');
  expect(schemaRequests).toBe(1);
});

test('reports incomplete schema suggestions without disabling the SQL editor', async ({ page }) => {
  await page.route('**/api/connections/*/schema', route =>
    route.fulfill({ status: 429, json: { error: 'Metadata request limit exceeded' } }));
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Schema suggestions are incomplete');
  const editor = page.locator('#sql-editor .cm-content');
  await editor.fill('SELECT 1;');
  await expect(editor).toContainText('SELECT 1;');
  await page.getByRole('button', { name: 'Run query' }).click();
  await expect(page.locator('#results-count')).toContainText('1 row');
});
