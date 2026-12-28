import { test, expect, type Locator, type Page } from '@playwright/test';
import { blockingViolations } from './axe';
import { FIXTURE_DOMAIN } from './fixtures';

/**
 * The one layout of the signed-in app. Every page has one main heading, one marked
 * entry in the sidebar and no sideways scroll. Run it against a local server on
 * the e2e test database (see fixtures.ts). It changes nothing.
 */
test.skip(
  !process.env.E2E_ENABLED || !process.env.E2E_STORAGE_STATE,
  'Set E2E_ENABLED=1, BASE_URL and E2E_STORAGE_STATE to run it',
);
// axe is injected as a script.
test.use({ bypassCSP: true });

interface AppPage {
  path: string;
  /** The title. Missing for a page of the fixture site, which has the title of its data. */
  title?: string;
  /** The entry of the sidebar that is marked. */
  entry: string;
}

const PAGES: AppPage[] = [
  { path: '/dashboard/domains', title: 'Sites', entry: 'Sites' },
  { path: '/dashboard/scans', title: 'Page scans', entry: 'Page scans' },
  { path: '/scheduled-scans', title: 'Schedules', entry: 'Schedules' },
  { path: '/profile', title: 'Profile', entry: 'Profile' },
  { path: '/profile/account', title: 'Profile', entry: 'Profile' },
  { path: '/profile/password', title: 'Profile', entry: 'Profile' },
  { path: '/profile/billing', title: 'Billing', entry: 'Billing' },
  { path: '/profile/branding', title: 'Branding', entry: 'Branding' },
  { path: '/api-keys', title: 'API keys', entry: 'API keys' },
  { path: '/connected-apps', title: 'Connected apps', entry: 'Connected apps' },
];
/** Only an Agency plan has an entry for these. */
const AGENCY_PAGES: AppPage[] = [
  { path: '/clients', title: 'Clients', entry: 'Clients' },
  { path: '/settings/team', title: 'Team', entry: 'Team' },
];
const PHONE = 390;
const WIDTHS = [PHONE, 800, 1440];

async function siteId(page: Page): Promise<string> {
  const { domains } = await (await page.request.get('/api/domains')).json();
  const site = domains.find(({ hostname }: { hostname: string }) => hostname === FIXTURE_DOMAIN);
  if (!site) throw new Error(`the account has no site ${FIXTURE_DOMAIN}`);
  return site.id;
}

const FINGER = 44;

/** The visible buttons and links in this part that are too low for a finger. */
async function lowTargets(part: Locator): Promise<string[]> {
  return part.locator('button, a').evaluateAll(
    (items, finger) =>
      items
        .filter((el) => el.checkVisibility())
        // Half a pixel less is only rounding.
        .filter((el) => el.getBoundingClientRect().height < finger - 0.5)
        .map((el) => `${el.textContent?.trim()}: ${el.getBoundingClientRect().height} px`),
    FINGER,
  );
}

/** The account of the browser gets an Agency plan. The server keeps the real one. */
async function useAgencyPlan(page: Page): Promise<void> {
  await page.route('**/api/auth/user', async (route) => {
    const response = await route.fetch();
    const user = await response.json();
    const account = { ...user.account, role: 'owner', plan: 'agency10' };
    await route.fulfill({ response, json: { ...user, plan: 'agency10', account } });
  });
  await page.route('**/api/ee/team', (route) =>
    route.fulfill({
      json: {
        seats: 3,
        used: 1,
        owner: { name: 'Olga Owner', email: 'olga@example.com' },
        members: [],
        invites: [],
        canManage: true,
      },
    }),
  );
  await page.route('**/api/ee/clients', (route) => route.fulfill({ json: { clients: [] } }));
}

async function checkPage(page: Page, { path, title, entry }: AppPage, width: number) {
  await page.goto(path);
  const h1 = page.locator('h1');
  await expect(h1.first()).toBeVisible();
  // The pages load their data after the head: wait until nothing loads.
  await expect(page.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await expect(h1).toHaveCount(1);
  if (title) await expect(h1).toHaveText(title);

  const wide = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    const { documentElement: root } = document;
    return Math.max(root.scrollWidth - root.clientWidth, main.scrollWidth - main.clientWidth);
  });
  expect(wide, 'sideways scroll').toBeLessThanOrEqual(0);
  expect(await blockingViolations(page)).toEqual([]);

  if (width === PHONE) {
    // The bar with "Menu", and the row of the title with the main button of the page.
    const bar = page.getByRole('button', { name: 'Menu', exact: true }).locator('..');
    expect(await lowTargets(bar)).toEqual([]);
    expect(await lowTargets(page.getByTestId('page-head'))).toEqual([]);
  }

  // On a phone the sidebar is behind the Menu button.
  if (width < 768) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const marked = page.getByRole('navigation', { name: 'Main' }).locator('[aria-current="page"]');
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText(entry);
  if (width === PHONE) expect(await lowTargets(page.getByRole('dialog'))).toEqual([]);
}

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const appPage of PAGES) {
      test(appPage.path, ({ page }) => checkPage(page, appPage, width));
    }
    for (const appPage of AGENCY_PAGES) {
      test(appPage.path, async ({ page }) => {
        await useAgencyPlan(page);
        await checkPage(page, appPage, width);
      });
    }

    test('the site page', async ({ page }) => {
      const path = `/dashboard/domains/${await siteId(page)}`;
      await checkPage(page, { path, title: FIXTURE_DOMAIN, entry: 'Overview' }, width);
    });

    test('a page report', async ({ page }) => {
      const id = process.env.E2E_REPORT_ID;
      test.skip(!id, 'Set E2E_REPORT_ID to a complete report of this account');
      // It belongs to the fixture site, and "Pages" is no entry yet.
      await checkPage(page, { path: `/dashboard/report/${id}`, entry: 'Overview' }, width);
    });

    test('the start opens the sites', async ({ page }) => {
      await page.goto('/dashboard?ref=mail');
      await expect(page).toHaveURL(/\/dashboard\/domains\?ref=mail$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Sites' })).toBeVisible();
    });
  });
}
