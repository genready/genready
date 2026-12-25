import { test, expect, type Locator, type Page } from '@playwright/test';
import type { AiBotView } from '../shared/aiBotTypes';
import { botView, connection, emptyBotView } from '../client/src/components/ai-bots/test-fixtures';
import { blockingViolations } from './axe';
import { FIXTURE_DOMAIN, openFixtureDomain } from './fixtures';

/**
 * The "AI bot visits" section on the domain dashboard and the Cloudflare connections on the
 * domains page.
 *
 * Cloudflare is called by the server, where page.route cannot see it, so the spec mocks
 * GenReady's own routes. No request of the spec reaches an AI bot or Cloudflare route, so the
 * server needs no Cloudflare client. The account of the session can have any plan: each test sets
 * the plan in the answer of GET /api/auth/user on its way to the page. Run the spec against a
 * local server on the e2e test database, never against production.
 *
 * Setup:
 *   E2E_ENABLED=1
 *   BASE_URL=http://localhost:5055
 *   E2E_STORAGE_STATE=<saved session of an account owner>
 *   E2E_DOMAIN=<hostname>                     # optional, see fixtures.ts
 *   E2E_SCREENSHOT_DIR=<dir>                  # optional: full-page shots at 375, 768, 1440
 */
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR;

const AUTH_USER = /\/api\/auth\/user$/;
const EVENTS = /\/api\/events$/;
const ANY_AI_BOTS = /\/api\/(cloudflare\/|domains\/[^/]+\/ai-bots)/;
const VIEW = /\/api\/domains\/[^/]+\/ai-bots$/;
const BLOCK = /\/api\/domains\/[^/]+\/ai-bots\/blocks\/[^/]+$/;
const CONNECTIONS = /\/api\/cloudflare\/connections$/;
const DISCONNECT = /\/api\/cloudflare\/connections\/[^/]+$/;

const SECTION = 'section[aria-labelledby="ai-bots-heading"]';
const REFUSED_BOT = 'Claude-SearchBot';
const WARNING = /Your firewall refuses Claude-SearchBot/;

function json(data?: unknown) {
  return { contentType: 'application/json', body: JSON.stringify({ success: true, data }) };
}

/** The real user with another plan. Everything else stays. */
async function mockPlan(page: Page, plan: 'pro1' | 'free') {
  await page.route(AUTH_USER, async (route) => {
    const response = await route.fetch();
    const user = await response.json();
    // The client reads the plan of the account first (aiBotAccess). An admin has every feature.
    const changed = user && {
      ...user,
      role: 'user',
      plan,
      ...(user.account ? { account: { ...user.account, plan } } : {}),
    };
    await route.fulfill({ response, json: changed });
  });
}

/** `view` is called for each request, so a test can change the answer. */
async function mockAiBots(page: Page, view: () => AiBotView) {
  // The route that is added last wins, so this one gets only what no other mock takes.
  await page.route(ANY_AI_BOTS, (route) => route.abort());
  await page.route(CONNECTIONS, (route) => route.fulfill(json([])));
  await page.route(VIEW, (route) => route.fulfill(json(view())));
}

async function openSection(page: Page): Promise<Locator> {
  await openFixtureDomain(page);
  return page.getByRole('region', { name: 'AI bot visits', exact: true });
}

/** The view after "I block this on purpose". */
function blockedOnPurpose(): AiBotView {
  const view = botView();
  return {
    ...view,
    warnings: [],
    groups: view.groups.map((g) => ({
      ...g,
      bots: g.bots.map((b) => (b.bot === REFUSED_BOT ? { ...b, block: 'intentional' } : b)),
    })),
  };
}

async function shoot(page: Page, name: string) {
  if (!SCREENSHOT_DIR) return;
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
}

test.describe('AI bot visits', () => {
  test.skip(
    !process.env.E2E_ENABLED || !process.env.E2E_STORAGE_STATE,
    'Set E2E_ENABLED=1 and E2E_STORAGE_STATE (the session of an account owner)',
  );
  // For axe, see axe.ts.
  test.use({ bypassCSP: true });

  test.beforeEach(async ({ page }) => {
    // The section sends analytics events. The test must not write them.
    await page.route(EVENTS, (route) => route.fulfill(json()));
    await mockPlan(page, 'pro1');
  });

  test('shows the warning, the groups and the pages to fix', async ({ page }) => {
    await mockAiBots(page, () => botView());
    const section = await openSection(page);

    await expect(section.getByRole('heading', { name: WARNING })).toBeVisible();
    await expect(section).toContainText(
      'About 610 visits in the last 7 days were refused (error 403: access forbidden).',
    );
    await expect(section.getByRole('link', { name: /^How to fix/ })).toHaveAttribute(
      'href',
      '/help/ai-bot-visits#cloudflare',
    );
    await expect(section.getByText('Last 28 days', { exact: true })).toBeVisible();

    await expect(section.locator('dt')).toHaveText([
      'Answers a user now',
      'AI search',
      'Training',
      'Google and Bing',
    ]);
    const lines = section.locator('dd');
    await expect(lines.nth(0)).toContainText('ChatGPT 90');
    await expect(lines.nth(0)).toContainText('Claude 20 (3 refused)');
    await expect(lines.nth(1)).toContainText('OpenAI 1,190');
    await expect(lines.nth(1)).toContainText('Claude refused 2,400 times');
    await expect(lines.nth(2)).toContainText('ClaudeBot 4 (blocked by your robots.txt)');
    await expect(lines.nth(3)).toHaveText('No visits');

    const table = section.getByRole('table', { name: 'Fix these first' });
    await expect(table.locator('tbody tr')).toHaveCount(5);
    const withIssues = table.getByRole('row').filter({ hasText: '/submit-ai-tool' });
    await expect(withIssues).toContainText('4 open issues');
    await expect(withIssues.getByRole('link', { name: 'Open /submit-ai-tool' })).toHaveAttribute(
      'href',
      /\/report\/r1$/,
    );
    await expect(table.getByRole('row').filter({ hasText: '/old-guide' })).toContainText(
      'The page does not exist (error 404: not found)',
    );
    await expect(table.getByRole('button', { name: 'Scan /ai-tools/swimm' })).toBeVisible();
    await expect(section).toContainText(
      '120 visits used a bot name but could not be confirmed. They are not counted.',
    );
    await shoot(page, 'ai-bots');
  });

  test('has no horizontal scroll at 375 px', async ({ page }) => {
    await mockAiBots(page, () => botView());
    const section = await openSection(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(section.getByRole('heading', { name: WARNING })).toBeVisible();
    await expect(section.getByRole('table', { name: 'Fix these first' })).toBeVisible();

    const hiddenPx = await page.evaluate((selector) => {
      const extra = (el: Element | null) => (el ? el.scrollWidth - el.clientWidth : Infinity);
      // The card cuts what is too wide, so the page alone does not show it.
      const card = document.querySelector(selector)?.lastElementChild ?? null;
      return { page: extra(document.documentElement), card: extra(card) };
    }, SECTION);
    // The two widths are rounded, so 1 px is no scroll.
    expect(hiddenPx.page).toBeLessThanOrEqual(1);
    expect(hiddenPx.card).toBeLessThanOrEqual(1);
  });

  test('"I block this on purpose" removes the warning and Undo brings it back', async ({
    page,
  }) => {
    let blocked = false;
    const saves: string[] = [];
    await mockAiBots(page, () => (blocked ? blockedOnPurpose() : botView()));
    await page.route(BLOCK, (route) => {
      const request = route.request();
      saves.push(`${request.method()} ${request.url().split('/').pop()}`);
      blocked = request.method() === 'PUT';
      return route.fulfill(json());
    });

    const section = await openSection(page);
    const warning = section.getByRole('heading', { name: WARNING });
    await expect(warning).toBeVisible();
    await section.getByRole('button', { name: `I block this on purpose: ${REFUSED_BOT}` }).click();

    await expect(warning).toBeHidden();
    await expect(section.locator('dd').nth(1)).toContainText(`${REFUSED_BOT} blocked on purpose`);
    // The button is gone, so the focus goes to the heading of the section.
    await expect(
      section.getByRole('heading', { name: 'AI bot visits', exact: true }),
    ).toBeFocused();
    expect(saves).toEqual([`PUT ${REFUSED_BOT}`]);

    await section.getByRole('button', { name: `Undo: ${REFUSED_BOT} blocked on purpose` }).click();
    await expect(warning).toBeVisible();
    expect(saves).toEqual([`PUT ${REFUSED_BOT}`, `DELETE ${REFUSED_BOT}`]);
  });

  test('a site without a connection shows the card that connects Cloudflare', async ({ page }) => {
    await mockAiBots(page, () => emptyBotView({ state: 'not_connected' }));
    const section = await openSection(page);
    await expect(section).toContainText(
      `Connect Cloudflare to see which AI bots visit ${FIXTURE_DOMAIN}`,
    );
    await expect(section).toContainText('It cannot change anything in Cloudflare.');
    await shoot(page, 'ai-bots-not-connected');

    // The mock stops the request, so the browser never leaves for Cloudflare.
    const connect = page.waitForRequest(/\/api\/cloudflare\/connect\?domain=[0-9a-f-]{36}$/);
    await section.getByRole('button', { name: 'Connect Cloudflare' }).click();
    await connect;
  });

  test('a free account sees the upgrade card', async ({ page }) => {
    // The route that is added last wins.
    await mockPlan(page, 'free');
    await mockAiBots(page, () => botView());
    const section = await openSection(page);
    await expect(section).toContainText('See which AI bots visit your site');
    await expect(section).toContainText('Included in the Pro and Agency plans.');
    await expect(section.getByRole('link', { name: 'See plans' })).toHaveAttribute(
      'href',
      '/pricing',
    );
    await shoot(page, 'ai-bots-upgrade');
  });

  test('the state "linking" turns into numbers after one poll', async ({ page }) => {
    // The page asks again after 10 seconds.
    test.slow();
    let linked = false;
    let answersWithNumbers = 0;
    await mockAiBots(page, () => {
      if (!linked) return emptyBotView({ state: 'linking' });
      answersWithNumbers++;
      return botView();
    });
    const section = await openSection(page);
    await expect(section).toContainText(
      'GenReady is looking for this site in your Cloudflare account.',
    );

    linked = true;
    await expect(section.getByRole('heading', { name: WARNING })).toBeVisible({ timeout: 20_000 });
    await expect(section).not.toContainText('GenReady is looking for this site');
    expect(answersWithNumbers).toBe(1);
  });

  test('has no critical or serious accessibility violations', async ({ page }) => {
    await mockAiBots(page, () => botView());
    const section = await openSection(page);
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(section.getByRole('heading', { name: WARNING })).toBeVisible();
      expect(await blockingViolations(page, SECTION), `at ${width} px`).toEqual([]);
    }
  });

  test('the domains page lists the connection and disconnects it', async ({ page }) => {
    let connected = true;
    await mockAiBots(page, () => botView());
    await page.route(CONNECTIONS, (route) => route.fulfill(json(connected ? [connection()] : [])));
    await page.route(DISCONNECT, (route) => {
      if (route.request().method() !== 'DELETE') return route.abort();
      connected = false;
      return route.fulfill(json());
    });

    await page.goto('/domains');
    const panel = page.getByRole('region', { name: 'Cloudflare', exact: true });
    await expect(panel.getByText('Acme Agency', { exact: true })).toBeVisible();
    await expect(panel.getByText('Connected', { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Connect another account' })).toBeVisible();
    await shoot(page, 'ai-bots-connections');

    await panel.getByRole('button', { name: 'Disconnect Acme Agency' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('Disconnect Acme Agency?');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(connected).toBe(true);

    await panel.getByRole('button', { name: 'Disconnect Acme Agency' }).click();
    await dialog.getByRole('button', { name: 'Disconnect' }).click();
    await expect(panel.getByText('Acme Agency', { exact: true })).toBeHidden();
    await expect(panel.getByRole('button', { name: 'Connect Cloudflare' })).toBeVisible();
  });
});
