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
  [`GET /api/connections/${connectionId}/columns`]: {
    schema: 'sales', table: 'orders', columns: [
      { name: 'order_id', data_type: 'integer', nullable: false, is_primary_key: true },
      { name: 'amount', data_type: 'numeric', nullable: true, is_primary_key: false },
    ],
  },
  'GET /api/queries': [],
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
