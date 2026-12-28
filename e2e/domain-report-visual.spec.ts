import { test, expect, type Page } from '@playwright/test';
import { openFixtureDomain } from './fixtures';

/**
 * Visual regression for the domain Site Health Report hero.
 *
 * The hero is the surface that has to keep matching the single-URL report
 * (design doc § 4.6): rings on the left, homepage screenshot on the right,
 * the head of the page above. Structural drift there is easy to introduce and hard to
 * see in a diff, so this spec pins both the layout relationships and the
 * pixels.
 *
 * Baselines live in `domain-report-visual.spec.ts-snapshots/` and are tied to
 * the fixture domain AND the platform. They were made on Linux Chromium from
 * the hdrobots.com run in the e2e test database. Regenerate with
 * `npx playwright test e2e/domain-report-visual.spec.ts --update-snapshots`
 * after a new site analysis changes the scores, or when running on a machine
 * whose font rendering differs from the one that produced them.
 *
 * Setup:
 *   E2E_ENABLED=1
 *   BASE_URL=http://localhost:5000
 *   E2E_STORAGE_STATE=<saved logged-in state>   # domain reports need auth
 *   E2E_DOMAIN=<hostname>                       # optional, see fixtures.ts
 */

/** Widths from the visual-regression rule in the web testing standards. */
const BREAKPOINTS = [
  { name: 'mobile', width: 375, height: 900 },
  { name: 'tablet', width: 768, height: 1000 },
  { name: 'desktop', width: 1440, height: 1000 },
];

/** The page scrolls in a box, and the box cuts a hero that is higher than the window. */
const HERO_PICTURE_HEIGHT = 1600;

async function openCompletedReport(page: Page) {
  await openFixtureDomain(page);

  // The hero only exists once a run is complete; anything else (no run,
  // mid-flight, failed) means the fixture domain is not usable here.
  await expect(page.getByTestId('domain-identity-bar')).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('site-health-hero')).toBeVisible({ timeout: 30000 });
}

/**
 * Screenshot capture is lazy and the shot comes from a third-party homepage,
 * so its pixels are never stable - mask it. The run timestamp moves whenever
 * the fixture is re-analyzed, so mask that too; the delta chip alongside it
 * carries the same information for the structural assertions.
 */
function unstableRegions(page: Page) {
  return [page.getByTestId('report-screenshot-panel'), page.getByTestId('domain-run-stamp')];
}

test.describe('Domain Site Health Report - hero', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');
  test.skip(!process.env.E2E_STORAGE_STATE, 'Set E2E_STORAGE_STATE: domain reports need a login');

  test.beforeEach(async ({ page }) => {
    await openCompletedReport(page);
  });

  test('rings sit left of the screenshot on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });

    const scores = page.getByTestId('hero-scores');
    const screenshot = page.getByTestId('report-screenshot-panel');
    await expect(scores).toBeVisible();
    await expect(screenshot).toBeVisible();

    const scoresBox = await scores.boundingBox();
    const screenshotBox = await screenshot.boundingBox();
    if (!scoresBox || !screenshotBox) throw new Error('hero columns are not laid out');

    // Two columns, scores first: the score column ends before the screenshot
    // column starts, and both sit on the same row.
    expect(scoresBox.x + scoresBox.width).toBeLessThanOrEqual(screenshotBox.x + 1);
    expect(Math.abs(scoresBox.y - screenshotBox.y)).toBeLessThan(24);
  });

  test('columns stack, scores first, on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });

    const scoresBox = await page.getByTestId('hero-scores').boundingBox();
    const screenshotBox = await page.getByTestId('report-screenshot-panel').boundingBox();
    if (!scoresBox || !screenshotBox) throw new Error('hero columns are not laid out');

    expect(screenshotBox.y).toBeGreaterThan(scoresBox.y);
  });

  test('labels the ring Crawlability, matching the single-URL report', async ({ page }) => {
    await expect(page.getByTestId('site-health-hero').getByText('Crawlability')).toBeVisible();
    await expect(page.getByText('Agent access')).toHaveCount(0);
  });

  test('the hostname is the page h1, exactly once', async ({ page }) => {
    const h1 = page.locator('h1');
    await expect(h1).toHaveCount(1);
    await expect(h1).toBeVisible();
    // The identity bar owns it - not the hero, and not both.
    await expect(page.getByTestId('domain-identity-bar').locator('h1')).toHaveCount(1);
  });

  test('the identity bar states the verification status', async ({ page }) => {
    const bar = page.getByTestId('domain-identity-bar');
    const verified = bar.getByText('Verified', { exact: true });
    const unverified = bar.getByText('Not verified', { exact: false });
    expect((await verified.count()) + (await unverified.count())).toBeGreaterThan(0);
  });

  for (const { name, width, height } of BREAKPOINTS) {
    test(`hero renders without overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const overflows = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      );
      expect(overflows, `${name} viewport scrolls horizontally`).toBe(false);
    });

    test(`hero matches its ${name} baseline`, async ({ page }) => {
      await page.setViewportSize({ width, height: HERO_PICTURE_HEIGHT });
      // Fonts settle after layout; without this the first paint can diff.
      await page.evaluate(() => document.fonts.ready);
      await expect(page.getByTestId('site-health-hero')).toHaveScreenshot(
        `site-health-hero-${name}.png`,
        { mask: unstableRegions(page) },
      );
    });

    test(`identity bar matches its ${name} baseline`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => document.fonts.ready);
      await expect(page.getByTestId('domain-identity-bar')).toHaveScreenshot(
        `domain-identity-bar-${name}.png`,
        { mask: unstableRegions(page) },
      );
    });
  }
});

test.describe('Domain Site Health Report - a shared report', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');
  test.skip(!process.env.E2E_STORAGE_STATE, 'Set E2E_STORAGE_STATE: the fixture site needs it');

  // The fixture account does not share its sites, so the answer of the server
  // gets the flag of a reader here. Only the page is under test.
  test('a reader gets the hero and the parts on one page', async ({ page }) => {
    await openCompletedReport(page);
    const siteId = new URL(page.url()).pathname.split('/').pop();
    await page.route(`**/api/domains/${siteId}`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), isOwner: false } });
    });
    await page.goto(`/domains/${siteId}`);
    await expect(page.getByTestId('site-health-hero')).toBeVisible({ timeout: 30000 });

    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('main h2')).toContainText([
      'Overview',
      'Issues and fixes',
      'Pages',
      'Agent readiness',
    ]);
    await expect(page.getByTestId('button-rerun-site-analysis')).toHaveCount(0);
    for (const { name, width, height } of BREAKPOINTS) {
      await page.setViewportSize({ width, height });
      const overflows = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      );
      expect(overflows, `${name} viewport scrolls horizontally`).toBe(false);
    }
  });
});
