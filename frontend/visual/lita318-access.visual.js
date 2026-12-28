import { test, expect } from '@playwright/test';

const projectId = '123e4567-e89b-42d3-a456-426614174001';
const dashId = '123e4567-e89b-42d3-a456-426614174002';
const sourceId = '123e4567-e89b-42d3-a456-426614174003';
const admin = { id: 'admin-1', name: 'Alex Rivera', role: 'admin', email: 'alex@example.test' };

test('LITA-318 project access fits viewport and reviews sources before publication', async ({ page }) => {
  let publicationPayload;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== 'http://litabase.test') return route.abort();
    if (url.pathname === '/') return route.fulfill({ path: 'dist/index.html' });
    if (url.pathname === '/js/theme-init.js') return route.fulfill({ path: 'dist/js/theme-init.js' });
    if (url.pathname.startsWith('/assets/')) return route.fulfill({ path: 'dist' + url.pathname });
    if (url.pathname.startsWith('/fonts/')) return route.fulfill({ path: 'dist' + url.pathname });
    const responses = {
      'POST /api/auth/login': { token: 'visual-test', user: admin },
      'GET /api/setup': { fresh: false },
      'GET /api/health/ready': { status: 'ready', checks: { metadata: 'ok' } },
      'GET /api/projects': [{ id: projectId, name: 'Sales' }],
      'GET /api/connections': [],
      'GET /api/queries': [],
      'GET /api/dashboards': [{
        id: 'existing-dashboard', name: 'Retention', description: 'Returning customers',
        widget_count: 1, updated_at: '2026-01-11T12:00:00Z',
        published: false, publication_stale: false,
        source_names: ['Orders warehouse'], created_by_name: 'Alex Rivera',
      }],
      'GET /api/admin': {
        accounts: [admin, { id: 'viewer-1', name: 'Jamie Chen', email: 'jamie@example.test', role: 'viewer', suspended: false }],
        invites: [], resources: [], grants: [], events: [],
      },
      [`GET /api/projects/${projectId}/members`]: [{
        user_id: 'viewer-1', name: 'Jamie Chen', email: 'jamie@example.test',
        installation_role: 'viewer', role: 'reader', suspended: false,
      }],
      [`GET /api/projects/${projectId}/publications`]: { project_id: projectId, items: [{
        dashboard_id: dashId, name: 'Revenue', published: false, direct_viewers: [],
      }] },
      [`GET /api/projects/${projectId}/sources`]: [{
        connection_id: sourceId, name: 'Orders warehouse', type: 'postgres',
      }],
      [`GET /api/dashboards/${dashId}`]: {
        id: dashId, name: 'Revenue', share_snapshot: '0123456789abcdef0123456789abcdef',
        widgets: [{ id: 'widget-1', query_id: 'query-1', chart_type: 'bar', connection_id: sourceId }],
      },
      [`PUT /api/projects/${projectId}/publications/${dashId}`]: { published: true },
    };
    const key = request.method() + ' ' + url.pathname;
    if (request.method() === 'PUT' && url.pathname === `/api/projects/${projectId}/publications/${dashId}`) {
      publicationPayload = request.postDataJSON();
    }
    if (!(key in responses)) throw new Error('Unexpected request ' + request.url());
    return route.fulfill({ json: responses[key] });
  });

  await page.goto('/');
  await page.locator('#login-email').fill(admin.email);
  await page.locator('#login-password').fill('visual-test');
  await page.locator('#login-form button[type=submit]').click();
  await expect(page.getByText('Returning customers')).toBeVisible();
  const navToggle = page.getByRole('button', { name: 'Toggle navigation' });
  if (page.viewportSize().width <= 760) await navToggle.click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const projectTab = page.getByRole('button', { name: 'Project access' });
  await projectTab.click();
  await expect(projectTab).toBeFocused();
  await expect(page.getByText('Project dashboard publications')).toBeVisible();

  const tabs = page.locator('#admin-tabs');
  const tabGeometry = await tabs.evaluate(el => ({
    scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
    height: el.getBoundingClientRect().height,
    rows: new Set([...el.querySelectorAll('button')].map(button =>
      Math.round(button.getBoundingClientRect().top))).size,
  }));
  expect(tabGeometry.scrollWidth).toBeLessThanOrEqual(tabGeometry.clientWidth);
  if (page.viewportSize().width <= 600) expect(tabGeometry.rows).toBeGreaterThan(1);
  else expect(tabGeometry.rows).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize().width);
  await page.keyboard.press('Tab');
  await expect(tabs.getByRole('button', { name: 'Invitations' })).toBeFocused();
  for (const label of ['Members', 'Project access', 'Invitations', 'Embeds', 'Audit log', 'System diagnostics']) {
    await expect(tabs.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize().width);
  const viewportName = page.viewportSize().width <= 600 ? 'mobile' : 'desktop';
  await page.screenshot({ path: `test-results/visual/lita318-access-${viewportName}.png`, fullPage: true });

  await page.getByRole('button', { name: 'Publish to project' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish Revenue to Sales?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Data sources used by widgets: Orders warehouse (postgres)');
  await expect(dialog).toContainText('Review each source and its audience before publishing.');
  await page.screenshot({ path: `test-results/visual/lita318-publish-review-${viewportName}.png`, fullPage: true });
  await dialog.getByRole('button', { name: 'Publish to project' }).click();
  await expect.poll(() => publicationPayload).toEqual({ dashboard_snapshot: '0123456789abcdef0123456789abcdef' });
});
