import { test, expect, type Page } from '@playwright/test';
import { FIXTURE_DOMAIN, openFixtureDomain } from './fixtures';

/**
 * Search Console UI: the connections panel on the domains page and the
 * "Google Search" section on the domain dashboard.
 *
 * Google is called by the server, where page.route cannot see it, so the spec
 * mocks GenReady's own Search Console routes instead. Run it against a local
 * server on the e2e test database, never against production.
 *
 * Setup:
 *   E2E_ENABLED=1
 *   BASE_URL=http://localhost:5055
 *   E2E_STORAGE_STATE=<saved Pro session>     # the chart is a paid view
 *   E2E_DOMAIN=<hostname>                     # optional, see fixtures.ts
 *   E2E_SCREENSHOT_DIR=<dir>                  # optional: full-page shots at 375, 768, 1440
 */
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

const CONNECTIONS = /\/api\/search-console\/connections$/;
const DISCONNECT = /\/api\/search-console\/connections\/[^/]+$/;
const SUMMARY = /\/api\/domains\/[^/]+\/search-console\/summary$/;
const DAILY = /\/api\/domains\/[^/]+\/search-console\/daily\?range=/;
const FIX = /\/api\/domains\/[^/]+\/search-console\/fixes\/[^/]+$/;

const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';

function json(data: unknown) {
  return { contentType: 'application/json', body: JSON.stringify({ success: true, data }) };
}

function isoDay(daysAgo: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/** 28 days of numbers that rise after a fix 12 days ago. */
function series() {
  return Array.from({ length: 28 }, (_, i) => {
    const daysAgo = 30 - i;
    const lift = daysAgo < 12 ? 1.6 : 1;
    return {
      date: isoDay(daysAgo),
      aiClicks: Math.round((3 + (i % 4)) * lift),
      aiImpressions: Math.round((80 + (i % 7) * 6) * lift),
      webClicks: 20 + (i % 5) * 2,
    };
  });
}

async function mockSearchConsole(page: Page) {
  await page.route(CONNECTIONS, (route) =>
    route.fulfill(
      json([
        {
          id: CONNECTION_ID,
          googleEmail: 'owner@example.com',
          status: 'active',
          properties: [
            {
              siteUrl: `sc-domain:${FIXTURE_DOMAIN}`,
              permissionLevel: 'siteOwner',
              domainIds: ['x'],
            },
            { siteUrl: 'https://shop.example.org/', permissionLevel: 'siteOwner', domainIds: [] },
          ],
        },
      ]),
    ),
  );
  await page.route(SUMMARY, (route) =>
    route.fulfill(
      json({
        status: 'ok',
        property: `sc-domain:${FIXTURE_DOMAIN}`,
        filtered: false,
        range: { start: isoDay(30), end: isoDay(3) },
        ai: { clicks: 128, impressions: 3412 },
        pages: [
          {
            url: `https://${FIXTURE_DOMAIN}/`,
            clicks: 210,
            impressions: 5400,
            openIssues: 4,
          },
          {
            url: `https://${FIXTURE_DOMAIN}/blog/robots-in-retail`,
            clicks: 64,
            impressions: 1900,
            openIssues: 2,
          },
        ],
      }),
    ),
  );
  await page.route(DAILY, (route) =>
    route.fulfill(
      json({
        status: 'ok',
        series: series(),
        markers: [
          {
            date: isoDay(12),
            fixes: [
              {
                findingId: '22222222-2222-4222-8222-222222222222',
                ruleId: 'content.entities.thin',
                primaryUrl: `https://${FIXTURE_DOMAIN}/blog/robots-in-retail`,
              },
            ],
          },
        ],
      }),
    ),
  );
  await page.route(FIX, (route) =>
    route.fulfill(
      json({
        status: 'ok',
        level: 'page',
        daysAfter: 9,
        before: { ai: { clicks: 11, impressions: 640 }, web: { clicks: 180, impressions: 5200 } },
        after: { ai: { clicks: 17, impressions: 910 }, web: { clicks: 196, impressions: 5600 } },
      }),
    ),
  );
}

async function shoot(page: Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

test.describe('Search Console UI', () => {
  test.skip(
    !process.env.E2E_ENABLED || !process.env.E2E_STORAGE_STATE,
    'Set E2E_ENABLED=1 and E2E_STORAGE_STATE (a Pro session)',
  );

  test.beforeEach(async ({ page }) => {
    await mockSearchConsole(page);
  });

  test('domains page lists the connection and confirms a disconnect', async ({ page }) => {
    let deleted = false;
    await page.route(DISCONNECT, (route) => {
      deleted = route.request().method() === 'DELETE';
      return route.fulfill({ contentType: 'application/json', body: '{"success":true}' });
    });

    await page.goto('/domains?gsc=connected&linked=1&verified=1');
    await expect(
      page.getByText('Connected. 1 site linked, 1 verified.', { exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard\/domains$/);

    const panel = page.getByRole('region', { name: 'Google Search Console', exact: true });
    await expect(panel.getByText('owner@example.com')).toBeVisible();
    await expect(panel.getByText('2 properties')).toBeVisible();
    await expect(panel.getByTestId('gsc-unlinked')).toContainText('shop.example.org');
    await shoot(page, 'domains');

    await panel.getByRole('button', { name: 'Disconnect owner@example.com' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Disconnect owner@example.com?');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(deleted).toBe(false);

    await panel.getByRole('button', { name: 'Disconnect owner@example.com' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect' }).click();
    await expect.poll(() => deleted).toBe(true);
  });

  test('domain dashboard shows Google Search with the chart and a fix', async ({ page }) => {
    await openFixtureDomain(page);
    const section = page.getByRole('region', { name: 'Google Search', exact: true });
    await expect(section).toContainText(
      'Google AI answers, last 28 days: 3,412 impressions, 128 clicks',
    );
    const chart = section.getByRole('img', { name: /Last 28 days: .* Google AI impressions/ });
    await expect(chart).toBeVisible();
    await expect(chart).toHaveCount(1);
    await expect(chart.locator('svg.recharts-surface')).toHaveAttribute('aria-hidden', 'true');
    await expect(section.getByRole('button', { name: '28 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(section.locator('.recharts-reference-line')).toHaveCount(1);
    await expect(section.getByTestId('gsc-pages')).toContainText('/blog/robots-in-retail');

    // The issues section comes after Google Search.
    const order = await page.evaluate(() => {
      const google = document.getElementById('google-search-heading');
      const issues = document.getElementById('issues-heading');
      if (!google || !issues) return null;
      return google.compareDocumentPosition(issues) & Node.DOCUMENT_POSITION_FOLLOWING;
    });
    expect(order).toBeTruthy();
    await section.scrollIntoViewIfNeeded();
    await shoot(page, 'dashboard');

    await section.getByTestId('gsc-marker').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Facts & Details');
    await expect(dialog).toContainText('After (9 days)');
    await expect(dialog).toContainText('9 days after the fix so far.');
    if (SCREENSHOT_DIR) {
      for (const width of [375, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.screenshot({ path: `${SCREENSHOT_DIR}/fix-dialog-${width}.png` });
      }
    }
  });
});
