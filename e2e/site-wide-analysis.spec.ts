import { test, expect } from '@playwright/test';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';

test.describe('Site-wide analysis', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

  test('add domain flow', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    await expect(page.locator('h1')).toContainText('Your sites');

    await page.click('text=Analyze a full site');
    await page.fill('input[placeholder="example.com"]', 'test-domain.example');
    await page.click('text=Analyze site');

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
    await expect(page.locator('text=Crawlability').first()).toBeVisible();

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

  // This test previously measured section[aria-labelledby="report-heading"]
  // on the domain report - an element that sits above the issues list and
  // therefore can never move regardless of what mounts below it, so the
  // assertion held unconditionally. Moving it to the single-URL report's
  // crawlability section (see below) fixes the "wrong element" half of that
  // bug: all ten crawl-* buttons are absent until GET /api/help/keys
  // resolves (grep -c "crawl-" client/src/lib/metric-help.ts is 0, so none
  // of them exist in the local fallback map that's used while the CMS
  // request is in flight - client/src/lib/help-availability.ts).
  //
  // It cannot be finished into a real, non-flaky assertion, though, because
  // of how those buttons are mounted:
  //
  // 1. Every crawl-* LearnMore sits inside a CollapsibleMetric
  //    (client/src/components/crawlability-analysis.tsx:429-738) and none of
  //    those ten call sites pass `defaultOpen` - they all start closed
  //    (client/src/components/ui/collapsible-metric.tsx:36). A closed panel
  //    renders its children into a wrapper clipped to `max-height: 0` with
  //    `overflow: hidden` (collapsible-metric.tsx:90-93), so a button
  //    changing from absent to present while the panel is closed produces no
  //    visible height change at all - there is nothing for a bounding-box
  //    diff to catch. A shift only exists if a panel is opened *while* the
  //    keys request is still in flight, so the button pops in after the
  //    panel's `useEffect` on `[isOpen, children]` has already measured and
  //    locked in the shorter height (collapsible-metric.tsx:43-47).
  // 2. With the Fix 1 wiring in place, HelpPanelProvider fires
  //    GET /api/help/keys as soon as `report` data exists
  //    (client/src/pages/report.tsx:402,442) - page load, well before the
  //    crawlability card can even render, since that card is gated behind
  //    `isComplete` (report.tsx:405,655) and a real scan reaching `complete`
  //    takes far longer than a same-origin JSON fetch. Under real,
  //    unintercepted timing there is no reachable window in which a panel
  //    can be opened before the keys resolve, so a faithful run of this test
  //    would find before === after every time - vacuously true again, just
  //    for a timing reason instead of a wrong-element reason.
  // 3. Forcing that window with page.route() to hold the response open
  //    doesn't fix that: CollapsibleMetric's re-measure-on-children-change
  //    behavior fires the same way regardless of *why* the button arrived
  //    late, so an intercepted version of this test would show the same
  //    height delta whether Fix 1's wiring is correct or reverted. It would
  //    not be testing the thing Fix 1 changed - it would just always fail
  //    (or need the assertion weakened to expect a shift), which is the
  //    outcome this rewrite was told explicitly not to ship.
  //
  // A meaningful check here would need to assert on request timing (e.g.
  // "the keys request has already resolved by the time #crawlability is
  // visible") rather than on y/height, which is a different kind of test
  // than the one this spec asks for. Left as fixme rather than shipping a
  // third vacuous bounding-box assertion.
  test.fixme('help keys resolving does not shift content near the crawlability section', async () => {});
});
