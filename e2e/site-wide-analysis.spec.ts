import { test, expect } from '@playwright/test';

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
    await expect(page.locator('#issues-heading')).toBeVisible();
    await expect(page.getByTestId('button-scroll-content')).toHaveCount(0);
    await expect(page.locator('text=Agent access')).toBeVisible();

    for (const width of [375, 768, 1440]) {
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

  test('issue cards open contextual help', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    await page.locator('a[href^="/domains/"]').first().click();
    await expect(page.locator('#issues-heading')).toBeVisible({ timeout: 10000 });

    // Expand the first issue, then open its help if the metric has an article.
    await page.locator('#issues-heading').locator('..').locator('button').first().click();
    const learnMore = page.locator('[data-testid^="learn-more-"]').first();
    // Availability degrades to the local fallback map until GET /api/help/keys
    // resolves (help-availability.ts), so a CMS-only metric's button can mount
    // a beat after the card expands - poll instead of a single count() snapshot.
    const helpAvailable = await learnMore
      .waitFor({ state: 'attached', timeout: 3000 })
      .then(() => true)
      .catch(() => false);
    test.skip(!helpAvailable, 'No issue on this domain has a help article yet');

    await learnMore.click();

    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();

    // Wiring-level assertions only. splitHelpSections deliberately leaves a
    // section null when an article's headings don't match the alias table -
    // documented graceful degradation that scripts/help-content-audit.ts
    // exists to catch as an editorial backlog item, not a code regression.
    // Hard-requiring all three sections here would couple this test to
    // whichever article the first expanded card on the first-loaded domain
    // happens to have, which is exactly the false-failure mode to avoid.
    await expect(drawer.getByRole('heading', { level: 2 }).first()).toBeVisible();
    await expect(drawer.locator('text=Your Result')).toBeVisible();
    const sectionLabels = drawer
      .locator('h3')
      .filter({ hasText: /What it measures|Why it matters for AI|How to improve/ });
    await expect(sectionLabels.first()).toBeVisible();

    // Opening help must not collapse the card it was opened from.
    await expect(learnMore).toBeVisible();

    await drawer.getByLabel('Close help panel').click();
    // The drawer is a permanently-mounted, transform-toggled panel
    // (help-panel.tsx never sets display:none or unmounts it), so its
    // bounding box stays non-empty off-screen and Playwright's toBeVisible()
    // would still report true. Assert the actual close mechanism instead.
    await expect(drawer).toHaveClass(/translate-x-full/);
  });

  test('help keys resolving does not shift the report hero', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    await page.locator('a[href^="/domains/"]').first().click();

    const hero = page.locator('section[aria-labelledby="report-heading"]');
    await expect(hero).toBeVisible({ timeout: 10000 });
    const before = await hero.boundingBox();

    // useHelpAvailability's only caller is LearnMore (learn-more-button.tsx),
    // and on the domain report LearnMore only mounts once an issue card is
    // expanded (issue-card.tsx's `{expanded && (...)}` block). Nothing
    // requests GET /api/help/keys until then, so the request has to be
    // provoked, not merely awaited - otherwise this assertion compares a
    // hero that nothing could have shifted.
    await expect(page.locator('#issues-heading')).toBeVisible({ timeout: 10000 });
    const keysResponse = page
      .waitForResponse((res) => res.url().includes('/api/help/keys'), { timeout: 3000 })
      .catch(() => {
        // Already cached from an earlier navigation in this run - nothing to
        // wait for.
      });
    await page.locator('#issues-heading').locator('..').locator('button').first().click();
    await keysResponse;
    await page.waitForTimeout(500);
    const after = await hero.boundingBox();

    expect(after?.y).toBe(before?.y);
    expect(after?.height).toBe(before?.height);
  });
});
