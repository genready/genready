import { test, expect, type Page } from '@playwright/test';

/**
 * A self-hosted copy in a real browser. Run it against a new, empty copy:
 *   E2E_SELF_HOST=1 BASE_URL=http://localhost:3030 npx playwright test e2e/self-host.spec.ts --project=chromium
 * The first test creates the first account, so the copy must have none. Never
 * run it against genready.ai: every test here fails there.
 */
test.skip(!process.env.E2E_SELF_HOST, 'Set E2E_SELF_HOST=1 and BASE_URL to run it on a copy');
test.describe.configure({ mode: 'serial' });

const CLOUD_TEXT = /pricing|\bupgrade\b|paid plan|free account|sign up/i;
const HIDDEN = ['/pricing', '/blog', '/help', '/support', '/privacy', '/terms', '/bot'];
const ACCOUNT = { username: 'owner', email: 'owner@example.com', password: 'A-long-pass-1!' };

/** The hosts of ours that the page asked for. */
function watchOurHosts(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => {
    const { hostname } = new URL(request.url());
    if (/(^|\.)(genready\.ai|hdrobots\.com)$/.test(hostname)) asked.push(request.url());
  });
  return asked;
}

test('the pages of the cloud do not exist, and no page may be in a search engine', async ({
  request,
}) => {
  for (const path of HIDDEN) expect((await request.get(path)).status(), path).toBe(404);
  for (const path of ['/', '/docs/api', '/docs/mcp']) {
    const answer = await request.get(path);
    expect(answer.status(), path).toBe(200);
    expect(answer.headers()['x-robots-tag'], path).toContain('noindex');
    expect(await answer.text(), path).not.toContain('hdrobots.com');
  }
});

test('the start page leads to the first account, and then to the scan form', async ({ page }) => {
  const asked = watchOurHosts(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/auth\/register$/);
  await expect(page.getByText('This server has no account yet.')).toBeVisible();
  await page.getByLabel('Username').fill(ACCOUNT.username);
  await page.getByLabel('Email').fill(ACCOUNT.email);
  await page.getByLabel('Password').fill(ACCOUNT.password);
  await page.getByTestId('button-register').click();
  await expect(page).toHaveURL(/\/dashboard\/scans$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Page scans' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(CLOUD_TEXT);
  expect(asked).toEqual([]);
});

test('the second visitor gets the sign-in and no way to sign up', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/auth\/login$/);
  await expect(page.getByRole('link', { name: 'Create one here' })).toHaveCount(0);
  await page.goto('/auth/register');
  await expect(page.getByText('Sign-up is closed on this server.')).toBeVisible();
});

test('the signed-in pages have no upgrade text', async ({ page }) => {
  await page.goto('/auth/login');
  await page.getByLabel('Email or username').fill(ACCOUNT.email);
  await page.getByLabel('Password').fill(ACCOUNT.password);
  await page.getByTestId('button-login').click();
  await expect(page).toHaveURL(/\/dashboard\/scans$/);
  const pages = [
    '/dashboard/scans',
    '/dashboard/domains',
    '/scheduled-scans',
    '/profile',
    '/api-keys',
    '/connected-apps',
    '/admin',
  ];
  for (const path of pages) {
    await page.goto(path);
    await expect(page.locator('h1, h2').first()).toBeVisible();
    await expect(page.locator('body'), path).not.toContainText(CLOUD_TEXT);
    await expect(page.locator('a[href*="/pricing"]'), path).toHaveCount(0);
  }
});
