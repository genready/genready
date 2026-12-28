import { test, expect, type Page } from '@playwright/test';

/**
 * The header and the footer of the public pages: they fit the screen, work
 * without a mouse, and are the same HTML for every person. Run it against a
 * local server on the e2e test database (see fixtures.ts), with SSR_ROUTES='*'.
 * Without E2E_STORAGE_STATE only the signed-in test is skipped.
 */
test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

const PAGES = ['/', '/pricing', '/blog', '/help', '/docs/api', '/docs/mcp'];
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 800, height: 1000 };
const DESKTOP = { width: 1440, height: 900 };
const FINGER = 44;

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

  test.describe('with a keyboard', () => {
    test.use({ viewport: DESKTOP });

    test('the Product menu opens, moves and closes', async ({ page }) => {
      await open(page, '/pricing');
      const button = page.getByTestId('product-menu-button');
      await button.focus();
      await page.keyboard.press('Enter');
      const first = page.getByRole('menuitem', { name: 'AI bot visits' });
      await expect(first).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('menuitem', { name: /JavaScript/ })).toBeFocused();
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
