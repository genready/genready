import { test, expect, type Page } from 'playwright-chromium';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';

test.describe('Site-wide analysis', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

  test('add domain flow', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    await expect(page.locator('h1')).toContainText('Your domains');

    await page.click('text=Add domain');
    await page.fill('input[placeholder="example.com"]', 'test-domain.example');
    await page.click('text=Add domain');

    await expect(page.locator('text=test-domain.example')).toBeVisible({ timeout: 5000 });
  });

  test('domain dashboard renders', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    const firstDomain = page.locator('a[href^="/domains/"]').first();
    await expect(firstDomain).toBeVisible({ timeout: 5000 });
    await firstDomain.click();

    await expect(page.locator('text=Run site analysis')).toBeVisible();
    await expect(page.locator('text=Domain AI Readiness')).toBeVisible();
  });

  test('site analysis discovery + curation flow', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    const firstDomain = page.locator('a[href^="/domains/"]').first();
    await firstDomain.click();

    await page.click('text=Run site analysis');
    // Wait for discovery → curation
    await expect(page.locator('text=Found')).toBeVisible({ timeout: 30000 });

    // Check the curation table
    await expect(page.locator('table')).toBeVisible();
    await expect(page.locator('text=Start analysis')).toBeVisible();
  });
});

test.describe('Site health report', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

  test('completed run renders the report', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    const firstDomain = page.locator('a[href^="/domains/"]').first();
    await firstDomain.click();

    await expect(page.locator('text=Site Health Report')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#top-actions-heading')).toBeVisible();
    await expect(page.locator('text=Agent readiness & discovery')).toBeVisible();

    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({
        path: `e2e/screenshots/site-health-report-${width}.png`,
        fullPage: true,
      });
    }
  });

  test('legacy run without site checks shows the legacy note', async ({ page }) => {
    // Requires a domain whose latest run predates the site_checks migration.
    test.skip(!process.env.E2E_LEGACY_DOMAIN_URL, 'Set E2E_LEGACY_DOMAIN_URL to run');
    await page.goto(String(process.env.E2E_LEGACY_DOMAIN_URL));
    await expect(page.locator('text=Run a new analysis to get this check').first()).toBeVisible({
      timeout: 10000,
    });
  });
});
