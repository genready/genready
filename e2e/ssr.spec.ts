import { test, expect } from '@playwright/test';

// playwright.config.ts defaults BASE_URL to http://localhost:5000, which on
// the production host is the live PM2 process. Without this gate a bare
// `npx playwright test` drives production. Applied at file scope so it also
// covers the ungrouped tests below.
test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

// The AI crawler condition: most do not execute JavaScript.
test.describe('server-rendered content without JavaScript', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');
  test.use({ javaScriptEnabled: false });

  for (const path of ['/privacy', '/terms', '/support', '/refund']) {
    test(`${path} renders readable content and its own canonical`, async ({ page }) => {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      // The site header renders its own <h1>Gen Ready</h1> logo on every
      // page (client/src/components/header.tsx), before the page's own
      // heading in DOM order. `.last()` targets the page-specific heading
      // instead of colliding with that shared, decorative one.
      await expect(page.locator('h1').last()).toBeVisible();
      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      expect(canonical).toContain(path);
    });
  }
});

test('hydration produces no mismatch warnings', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /hydrat/i.test(msg.text())) errors.push(msg.text());
  });
  await page.goto('/privacy');
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});

test('app routes are not indexable', async ({ page }) => {
  const response = await page.goto('/dashboard');
  expect(response?.headers()['x-robots-tag']).toContain('noindex');
});
