import { test, expect } from '@playwright/test';

/**
 * Fix files on the report page.
 *
 * Setup:
 *   E2E_ENABLED=1
 *   BASE_URL=http://localhost:5000
 *   E2E_REPORT_ID=<a complete report id>
 *   E2E_STORAGE_STATE=<saved Pro session>   # only for the Pro test
 */
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';
const REPORT_ID = process.env.E2E_REPORT_ID;

test.describe('fix files', () => {
  test.skip(!process.env.E2E_ENABLED || !REPORT_ID, 'Set E2E_ENABLED=1 and E2E_REPORT_ID');

  test('anonymous viewer sees summaries and a lock, never the file', async ({ browser }) => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/report/${REPORT_ID}?tab=fixes`);

    const section = page.getByTestId('fix-files-section');
    await expect(section).toBeVisible({ timeout: 30_000 });
    await expect(section.getByText('Sign up to unlock')).toBeVisible();
    await expect(page.getByTestId('fix-file-robots_txt').locator('li').first()).toBeVisible();
    await expect(page.locator('[data-testid^="fix-file-content-"]')).toHaveCount(0);
    await context.close();
  });

  test('Pro viewer can download robots.txt', async ({ page }) => {
    test.skip(!process.env.E2E_STORAGE_STATE, 'Needs a saved Pro session');
    await page.goto(`${BASE_URL}/report/${REPORT_ID}?tab=fixes`);

    const robots = page.getByTestId('fix-file-robots_txt');
    await expect(robots).toBeVisible({ timeout: 30_000 });
    const download = robots.getByRole('button', { name: 'Download' });
    test.skip((await download.count()) === 0, 'robots.txt needs no change for this report');

    const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
    expect(file.suggestedFilename()).toBe('robots.txt');
  });
});
