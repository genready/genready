import { test, expect } from '@playwright/test';
import { blockingViolations } from './axe';

// Same gate as every other spec: without it a bare `npx playwright test` on
// the production host drives production (BASE_URL defaults to localhost:5000).
test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

/**
 * axe-core against the public pages, at desktop and phone width. Fails on
 * any critical or serious WCAG 2.1 AA violation, which is where the
 * pre-launch audit (checklist DEV-07) found a nameless menu button, low
 * contrast text and code blocks a keyboard could not scroll.
 *
 * axe is injected as a script, so the page's CSP has to be bypassed for the
 * test browser only.
 */

const PUBLIC_PAGES = [
  '/',
  '/pricing',
  '/for-agencies',
  '/wordpress',
  '/how-the-score-works',
  '/bot',
  '/site-scans',
  '/ai-visibility',
  '/js-rendering',
  '/ai-bot-visits',
  '/docs/api',
  '/docs/mcp',
  '/blog',
  '/help',
];

for (const viewport of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test.describe(`accessibility at ${viewport.name} width`, () => {
    test.use({
      bypassCSP: true,
      viewport: { width: viewport.width, height: viewport.height },
    });

    for (const pagePath of PUBLIC_PAGES) {
      test(`${pagePath} has no critical or serious violations`, async ({ page }) => {
        await page.goto(pagePath, { waitUntil: 'networkidle' });
        expect(await blockingViolations(page)).toEqual([]);
      });
    }
  });
}
