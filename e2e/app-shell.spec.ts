import { test, expect, type Locator, type Page } from '@playwright/test';
import type { AiVisibilityOverview } from '../shared/aiVisibilityTypes';
import { emptyBotView } from '../client/src/components/ai-bots/test-fixtures';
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
/** The parts of a site that have an address of their own. Overview has a test of its own. */
const SITE_PAGES: { part: string; title: string }[] = [
  { part: 'visibility', title: 'AI visibility' },
  { part: 'search', title: 'Google Search' },
  { part: 'bots', title: 'AI bot visits' },
  { part: 'issues', title: 'Issues and fixes' },
  { part: 'pages', title: 'Pages' },
  { part: 'agent-readiness', title: 'Agent readiness' },
  { part: 'settings', title: 'Site settings' },
];
/** The tabs of a page report in ?tab=. The Summary is the page without it. */
const REPORT_TABS = ['fixes', 'content', 'crawlability', 'agent-readiness', 'ai-view', 'history'];
const PHONE = 390;
const WIDTHS = [PHONE, 800, 1440];

async function siteId(page: Page): Promise<string> {
  const { domains } = await (await page.request.get('/api/domains')).json();
  const site = domains.find(({ hostname }: { hostname: string }) => hostname === FIXTURE_DOMAIN);
  if (!site) throw new Error(`the account has no site ${FIXTURE_DOMAIN}`);
  return site.id;
}

/** AI visibility of a site whose owner did not set it up yet. */
const NO_TRACKING: AiVisibilityOverview = {
  state: 'not_set_up',
  capacity: 'ok',
  nextCheck: null,
  latestWeek: null,
  series: [],
  markers: [],
  promptChanges: [],
  topSources: [],
  searchConsoleAvailable: false,
  progress: null,
  startLimit: null,
};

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

/**
 * The visible buttons and fields of the page that are too low for a finger. An invisible
 * area around a control counts. A checkbox does not: its label takes the press.
 */
async function lowControls(page: Page): Promise<string[]> {
  const controls =
    'button, a[data-button], summary, select, textarea, input:not([type=checkbox], [type=radio])';
  return page.locator('main').evaluate(
    (main, { controls, finger }) =>
      [...main.querySelectorAll<HTMLElement>(controls)]
        .filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 1)
        .map((el) => {
          const around = ['::before', '::after'].map((part) => {
            const area = getComputedStyle(el, part);
            return area.position === 'absolute' ? parseFloat(area.height) || 0 : 0;
          });
          const height = Math.max(el.getBoundingClientRect().height, ...around);
          return { height, name: el.ariaLabel || el.textContent?.trim() || el.id };
        })
        .filter(({ height }) => height < finger - 0.5)
        .map(({ height, name }) => `${name}: ${height} px`),
    { controls, finger: FINGER },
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

/** A part that the server has switched off has no page, and a test server has no keys. */
async function switchPartsOn(page: Page): Promise<void> {
  const answer = (path: RegExp, data: unknown) =>
    page.route(path, (route) => route.fulfill({ json: { success: true, data } }));
  await answer(/\/api\/domains\/[^/]+\/ai-visibility\?/, NO_TRACKING);
  await answer(/\/api\/domains\/[^/]+\/ai-bots$/, emptyBotView({ state: 'not_connected' }));
  await answer(/\/api\/(search-console|cloudflare)\/connections$/, []);
}

/** All levels. A phone shows only the level above, and an open menu hides the page from roles. */
const breadcrumb = (page: Page) => page.locator('nav[aria-label="Breadcrumb"] li');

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
    expect(await lowTargets(page.getByTestId('domain-identity-bar'))).toEqual([]);
    expect(await lowControls(page)).toEqual([]);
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

    for (const { part, title } of SITE_PAGES) {
      test(`the site part ${part}`, async ({ page }) => {
        await switchPartsOn(page);
        const path = `/dashboard/domains/${await siteId(page)}/${part}`;
        await checkPage(page, { path, title, entry: title }, width);
        await expect(breadcrumb(page)).toHaveCount(3);
        await expect(breadcrumb(page)).toContainText(['Sites', FIXTURE_DOMAIN, title]);
      });
    }

    test('a page report', async ({ page }) => {
      const id = process.env.E2E_REPORT_ID;
      test.skip(!id, 'Set E2E_REPORT_ID to a complete report of this account');
      // It belongs to the fixture site.
      await checkPage(page, { path: `/dashboard/report/${id}`, entry: 'Pages' }, width);
      await expect(breadcrumb(page)).toHaveCount(4);
      await expect(breadcrumb(page)).toContainText(['Sites', FIXTURE_DOMAIN, 'Pages']);
    });

    test('the tabs of a page report', async ({ page }) => {
      const id = process.env.E2E_REPORT_ID;
      test.skip(!id, 'Set E2E_REPORT_ID to a complete report of this account');
      for (const tab of REPORT_TABS) {
        const path = `/dashboard/report/${id}?tab=${tab}`;
        await checkPage(page, { path, entry: 'Pages' }, width);
        await expect(page).toHaveURL(new RegExp(`[?&]tab=${tab}$`));
        // A phone shows the closed sections too. A History that was never open is not a report-part.
        const shown = page.locator('.report-part:visible');
        if (width < 768) await expect(shown).not.toHaveCount(0);
        else await expect(shown).toHaveCount(1);
      }
    });

    test('the start opens the sites', async ({ page }) => {
      await page.goto('/dashboard?ref=mail');
      await expect(page).toHaveURL(/\/dashboard\/domains\?ref=mail$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Sites' })).toBeVisible();
    });
  });
}

test('an open issue card on a phone has no low controls', async ({ page }) => {
  await page.setViewportSize({ width: PHONE, height: 900 });
  await page.goto(`/dashboard/domains/${await siteId(page)}/issues`);
  // This issue has more pages than the card of a phone shows, so it has every control.
  await page.locator('main button[aria-expanded]').filter({ hasText: 'Page Size' }).click();
  await expect(page.getByRole('button', { name: /^Show all \d+ pages$/ })).toBeVisible();
  expect(await lowControls(page)).toEqual([]);
});

test('the arrow keys move between the tabs of a report, and Back leaves it', async ({ page }) => {
  const id = process.env.E2E_REPORT_ID;
  test.skip(!id, 'Set E2E_REPORT_ID to a complete report of this account');
  await page.goto('/dashboard/scans');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto(`/dashboard/report/${id}`);
  const tab = (name: string) => page.getByRole('radio', { name, exact: true });
  await tab('Summary').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Fixes')).toBeChecked();
  await expect(page).toHaveURL(/[?&]tab=fixes$/);
  await expect(page.getByText('Fix Checklist')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/[?&]tab=content$/);
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/[?&]tab=fixes$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard\/scans$/);
});

test('the score rings open their tab and move the focus to it', async ({ page }) => {
  const id = process.env.E2E_REPORT_ID;
  test.skip(!id, 'Set E2E_REPORT_ID to a complete report of this account');
  await page.goto(`/dashboard/report/${id}`);
  // The scan field is far down: the page must not jump to it.
  await expect(page.getByTestId('input-url')).not.toBeFocused();
  await page
    .getByRole('button', { name: /Crawlability/ })
    .first()
    .click();
  await expect(page).toHaveURL(/[?&]tab=crawlability$/);
  await expect(
    page.getByRole('heading', { level: 2, name: 'Crawlability', exact: true }),
  ).toBeFocused();
});

test('print shows the whole report without the menu', async ({ page }) => {
  const id = process.env.E2E_REPORT_ID;
  test.skip(!id, 'Set E2E_REPORT_ID to a complete report of this account');
  await page.goto(`/dashboard/report/${id}?tab=content`);
  await expect(page.getByRole('radio', { name: 'Content', exact: true })).toBeChecked();
  await expect(page.locator('.report-part')).toHaveCount(6);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  for (const name of [
    'Summary',
    'Fixes',
    'Content',
    'Crawlability',
    'Agent readiness',
    'What AI reads',
  ]) {
    await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible();
  }
  // A History that nobody opened has no chart.
  await expect(page.getByRole('heading', { level: 2, name: 'History', exact: true })).toBeHidden();
  // Nothing is cut: the paper is as high as the page.
  const cut = await page.locator('main').evaluate((main) => main.scrollHeight - main.clientHeight);
  expect(cut).toBeLessThanOrEqual(1);
});
