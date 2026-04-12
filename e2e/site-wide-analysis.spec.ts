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
