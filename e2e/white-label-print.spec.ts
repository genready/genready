import { test, expect } from '@playwright/test';

// Guards the three brand leaks fixed in the 2026-09-12 white-label PDF work:
// a hardcoded genready- filename, a GenReady document.title reaching the PDF
// /Title, and no rendering test at all.
const JOB_ID = process.env.E2E_REPORT_ID;
const ANALYSIS_ID = process.env.E2E_SITE_ANALYSIS_ID;
const WL = 'wl=1&brand=Acme%20Digital&color=%231d4ed8&client=Northwind%20Ltd';

test.describe('white-label print documents', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');
  test.skip(!process.env.E2E_STORAGE_STATE, 'Set E2E_STORAGE_STATE to an Agency storageState');
  test.skip(!JOB_ID || !ANALYSIS_ID, 'Set E2E_REPORT_ID and E2E_SITE_ANALYSIS_ID');

  for (const [label, path] of [
    ['single report', `/print/report/${JOB_ID}`],
    ['site analysis', `/print/site-analysis/${ANALYSIS_ID}`],
  ] as const) {
    test(`${label}: white-label render mentions GenReady nowhere`, async ({ page }) => {
      await page.goto(`${path}?${WL}`);
      await page.waitForSelector('[data-print-ready="true"]', { timeout: 30000 });

      await expect(page.locator('body')).toContainText('Acme Digital');
      const body = (await page.locator('body').innerText()).toLowerCase();
      expect(body).not.toContain('genready');
      expect((await page.title()).toLowerCase()).not.toContain('genready');
    });

    test(`${label}: GenReady render does mention GenReady`, async ({ page }) => {
      // Without this, the assertion above would pass against an empty page.
      await page.goto(path);
      await page.waitForSelector('[data-print-ready="true"]', { timeout: 30000 });
      expect((await page.locator('body').innerText()).toLowerCase()).toContain('genready');
    });
  }
});
