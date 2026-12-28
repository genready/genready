import { test, expect } from '@playwright/test';

/**
 * Markdown for agents evidence on the report page.
 *
 * Setup:
 *   E2E_ENABLED=1
 *   BASE_URL=http://localhost:5000
 *   E2E_REPORT_ID=<a complete report id scanned after this change>
 */
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';
const REPORT_ID = process.env.E2E_REPORT_ID;

test.describe('markdown for agents', () => {
  test.skip(!process.env.E2E_ENABLED || !REPORT_ID, 'Set E2E_ENABLED=1 and E2E_REPORT_ID');

  test('the evidence panel opens and shows the request', async ({ page }) => {
    await page.goto(`${BASE_URL}/report/${REPORT_ID}?tab=agent-readiness`);
    const section = page.getByTestId('agent-readiness-section');
    await expect(section).toBeVisible({ timeout: 30_000 });
    await section.getByRole('button', { name: /Markdown for agents/ }).click();
    const evidence = section.getByTestId('markdown-evidence');
    await evidence.getByText('Show what we checked').click();
    await expect(evidence.getByText('Accept:', { exact: true })).toBeVisible();
    await expect(evidence.getByText(/curl -sS -D -/)).toBeVisible();
  });
});
