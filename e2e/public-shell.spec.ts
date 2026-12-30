import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * The header and the footer of the public pages: they fit the screen, work
 * without a mouse, and are the same HTML for every person. Run it against a
 * local server on the e2e test database (see fixtures.ts), with SSR_ROUTES='*'.
 * Without E2E_STORAGE_STATE only the signed-in test is skipped.
 */
test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

const PAGES = [
  '/',
  '/site-scans',
  '/ai-visibility',
  '/pricing',
  '/blog',
  '/help',
  '/docs/api',
  '/docs/mcp',
];
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 800, height: 1000 };
const DESKTOP = { width: 1440, height: 900 };
const FINGER = 44;

/** The answer of /api/usage for a person who has no scans left today. */
async function useNoScansLeft(page: Page, plan: 'anonymous' | 'free'): Promise<void> {
  await page.route('**/api/usage', async (route) => {
    const response = await route.fetch();
    const usage = await response.json();
    const noneLeft = { used: 30, limit: 30, remaining: 0, scansToday: 30, dailyCap: 30 };
    await route.fulfill({ response, json: { ...usage, ...noneLeft, plan, isUnlimited: false } });
  });
}

const colorOf = (item: Locator) => item.evaluate((el) => getComputedStyle(el).color);

/** Hydrated: a click or a key before that does nothing. */
async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

const urlField = (page: Page) => page.locator('#scan input').first();

test.describe('no account', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const viewport of [PHONE, TABLET, DESKTOP]) {
    test.describe(`at ${viewport.width} px`, () => {
      test.use({ viewport });

      for (const path of PAGES) {
        test(`${path} fits the screen and has one main heading`, async ({ page }) => {
          await open(page, path);
          const tooWide = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(tooWide).toBeLessThanOrEqual(0);
          await expect(page.locator('h1')).toHaveCount(1);
        });
      }
    });
  }

  test.describe('at 320 px', () => {
    test.use({ viewport: { width: 320, height: 800 } });

    test('the tabs of the code examples do not make the API guide too wide', async ({ page }) => {
      await open(page, '/docs/api');
      const tooWide = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(tooWide).toBeLessThanOrEqual(0);
    });
  });

  test.describe('with a keyboard', () => {
    test.use({ viewport: DESKTOP });

    test('the Product menu opens, moves and closes', async ({ page }) => {
      await open(page, '/pricing');
      const button = page.getByTestId('product-menu-button');
      await button.focus();
      await page.keyboard.press('Enter');
      const first = page.getByRole('menuitem', { name: 'Page and site scans' });
      await expect(first).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('menuitem', { name: 'AI visibility' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(first).toBeHidden();
      await expect(button).toBeFocused();
    });

    for (const from of ['/pricing', '/']) {
      test(`Scan a page from ${from} leads to the URL field`, async ({ page }) => {
        await open(page, from);
        await page.getByRole('link', { name: 'Scan a page' }).focus();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(/\/#scan$/);
        await expect(urlField(page)).toBeInViewport({ ratio: 1 });
        await urlField(page).evaluate((field) => (field as HTMLElement).blur());
        for (let i = 0; i < 3; i++) {
          if (await urlField(page).evaluate((field) => field === document.activeElement)) break;
          await page.keyboard.press('Tab');
        }
        await expect(urlField(page)).toBeFocused();
      });
    }
  });

  test.describe('with a finger', () => {
    test.use({ viewport: PHONE });

    test('every link of the menu and the footer is 44 px high', async ({ page }) => {
      await open(page, '/pricing');
      const button = page.getByTestId('public-menu-button');
      await expect(button).toHaveText('Menu');
      const heights = (selector: string) =>
        page
          .locator(selector)
          .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
      const footer = await heights('footer nav a');
      await button.click();
      await expect(page.getByRole('menuitem', { name: 'Scan a page' })).toBeVisible();
      // The menu grows into place, so its first frames are smaller.
      await expect
        .poll(async () => Math.min(...(await heights('[role=menuitem]'))))
        .toBeGreaterThanOrEqual(FINGER);
      expect(footer.length).toBeGreaterThan(10);
      expect(Math.min(...footer)).toBeGreaterThanOrEqual(FINGER);
    });
  });

  test('the phone menu marks the open page', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await open(page, '/pricing');
    await page.getByTestId('public-menu-button').click();
    const current = page.getByRole('menuitem', { name: 'Pricing' });
    const other = page.getByRole('menuitem', { name: 'Blog' });
    expect(await colorOf(current)).not.toBe(await colorOf(other));
    const weightOf = (item: Locator) => item.evaluate((el) => getComputedStyle(el).fontWeight);
    expect(await weightOf(current)).not.toBe(await weightOf(other));
  });

  test.describe('on a report', () => {
    const report = `/report/${process.env.E2E_REPORT_ID}`;
    test.skip(!process.env.E2E_REPORT_ID, 'Set E2E_REPORT_ID to a complete report');

    test('the page works after the sign-up prompt of the phone menu closes', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await useNoScansLeft(page, 'anonymous');
      await open(page, report);
      const menu = page.getByTestId('public-menu-button');
      await menu.click();
      await page.getByRole('menuitem', { name: /scans left/ }).click();
      const prompt = page.getByRole('dialog');
      await expect(prompt).toBeVisible();
      await expect(prompt.locator(':focus')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(prompt).toBeHidden();
      await menu.click({ timeout: 3000 });
      await expect(page.getByRole('menuitem', { name: 'Pricing' })).toBeVisible();
    });

    // The browser asks for both at the same time, and either answer can come first.
    test('the report shows when its status answers last', async ({ page }) => {
      await page.route(/\/api\/report\/[^/]+\/status/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
      await page.goto(report);
      await expect(page.getByText(/AI Readiness Score/).first()).toBeVisible({ timeout: 10000 });
      await expect(page.getByText('Something went wrong')).toHaveCount(0);
    });

    for (const viewport of [TABLET, { width: 1100, height: 800 }]) {
      test(`the counter shows beside the menu at ${viewport.width} px`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await useNoScansLeft(page, 'anonymous');
        await open(page, report);
        await expect(page.getByTestId('scans-left-indicator-anon')).toBeVisible();
      });
    }
  });
});

test('the phone menu warns a signed-in person who has no scans left', async ({ browser }) => {
  const storageState = process.env.E2E_STORAGE_STATE;
  const reportId = process.env.E2E_REPORT_ID;
  test.skip(!storageState || !reportId, 'Set E2E_STORAGE_STATE and E2E_REPORT_ID');
  const context = await browser.newContext({ storageState, viewport: PHONE });
  const page = await context.newPage();
  await useNoScansLeft(page, 'free');
  // The account of a report reads it in the app. This person only has the link.
  await page.route(/\/api\/report\/[^/]+\/status/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), isOwner: false } });
  });
  // Not open(): this page asks for its screenshot again and again, so the network is never idle.
  await page.goto(`/report/${reportId}`);
  await expect(page.getByText(/AI Readiness Score/).first()).toBeVisible();
  await page.getByTestId('public-menu-button').click();
  const counter = page.getByRole('menuitem', { name: /scans left/ });
  const other = page.getByRole('menuitem', { name: 'Blog' });
  await expect(counter).toBeVisible();
  // text-red-600
  expect(await colorOf(counter)).toBe('rgb(220, 38, 38)');
  expect(await colorOf(other)).not.toBe('rgb(220, 38, 38)');
  await context.close();
});

// The server keeps the HTML of a public page and gives it to everybody.
test('a signed-in person gets the same HTML as a visitor', async ({ playwright, baseURL }) => {
  const storageState = process.env.E2E_STORAGE_STATE;
  test.skip(!storageState, 'Set E2E_STORAGE_STATE to a signed-in state');
  const htmlFor = async (path: string, state?: string): Promise<string> => {
    const client = await playwright.request.newContext({ baseURL, storageState: state });
    const html = await (await client.get(path)).text();
    await client.dispose();
    return html.replace(/nonce="[^"]*"/g, 'nonce=""');
  };
  for (const path of PAGES) {
    const visitor = await htmlFor(path);
    expect(visitor, path).toContain('__QUERY_STATE__');
    expect(await htmlFor(path, storageState), path).toBe(visitor);
  }
});
