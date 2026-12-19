import { test, expect } from '@playwright/test';

const user = { id: 1, name: 'Alex Rivera', role: 'admin', email: 'alex@example.test' };
const connectionId = '123e4567-e89b-42d3-a456-426614174000';
const responses = {
  'POST /api/auth/login': { token: 'visual-test', user },
  'GET /api/setup': { fresh: false },
  'GET /api/connections': [
    { id: connectionId, name: 'Warehouse', type: 'postgres', host: 'db.example.test' },
  ],
  [`GET /api/connections/${connectionId}/tables`]: {
    tables: [{ schema: 'sales', name: 'orders', type: 'table' }],
  },
  [`GET /api/connections/${connectionId}/schema`]: {
    tables: [{
      schema: 'sales', name: 'orders', type: 'table', columns: [
        { name: 'order_id', data_type: 'integer', normalized_type: 'number', nullable: false, is_primary_key: true },
        { name: 'amount', data_type: 'numeric', normalized_type: 'number', nullable: true, is_primary_key: false },
      ],
    }],
  },
  [`GET /api/connections/${connectionId}/columns`]: {
    schema: 'sales', table: 'orders', columns: [
      { name: 'order_id', data_type: 'integer', nullable: false, is_primary_key: true },
      { name: 'amount', data_type: 'numeric', nullable: true, is_primary_key: false },
    ],
  },
  'GET /api/queries': [],
  'GET /api/alerts': [
    {
      id: 'alert-1', name: 'Revenue floor', query_name: 'Monthly revenue',
      column_name: 'revenue', operator: 'lt', threshold: '100',
      cron_expression: '0 * * * *', is_active: true, last_evaluated_at: null,
    },
  ],
  'POST /api/queries/run': { columns: ['one'], rows: [[1]], rowCount: 1 },
  'GET /api/dashboards': [
    { id: 1, name: 'Revenue', description: 'Monthly sales by region', widget_count: 4, updated_at: '2026-01-10T12:00:00Z' },
    { id: 2, name: 'Retention', description: 'Returning customers', widget_count: 1, updated_at: '2026-01-11T12:00:00Z' },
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
    if (pathname.startsWith('/assets/')) return route.fulfill({ path: 'dist' + pathname });
    const json = responses[request.method() + ' ' + pathname];
    if (!json) throw new Error('Unexpected request ' + request.url());
    return route.fulfill({ json });
  });
  await page.goto('/');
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
  await page.getByRole('button', { name: 'Project setup' }).click();
  await expect(page.getByText(/Explore six sample orders/)).toBeVisible();
  await capture(page, 'project-setup');
});

test('threshold alerts page renders saved alert details', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'Threshold Alerts' }).click();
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
  await page.getByRole('button', { name: 'Connections' }).click();
  await expect(page.getByText('Warehouse')).toBeVisible();
  await page.getByRole('button', { name: 'Tables', exact: true }).click();
  await expect(page.getByText('sales.orders')).toBeVisible();
  await page.getByRole('button', { name: 'Show columns' }).click();
  await expect(page.getByText('order_id')).toBeVisible();
  await expect(page.getByText('Primary key')).toBeVisible();
  await capture(page, 'schema-browser');
});

test('SQL editor autocompletes authorized tables and columns', async ({ page }) => {
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();

  if (page.viewportSize().width < 700) await page.locator('#sidebar-toggle').click();
  await page.getByRole('button', { name: 'SQL Editor' }).click();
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
  await page.getByRole('button', { name: 'SQL Editor' }).click();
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
  await page.getByRole('button', { name: 'SQL Editor' }).click();
  await expect(page.getByRole('status')).toContainText('Schema suggestions are incomplete');
  const editor = page.locator('#sql-editor .cm-content');
  await editor.fill('SELECT 1;');
  await expect(editor).toContainText('SELECT 1;');
  await page.getByRole('button', { name: 'Run Query' }).click();
  await expect(page.locator('#results-count')).toContainText('1 row');
});
