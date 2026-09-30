import { existsSync } from 'node:fs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser } from 'playwright-chromium';
import { readPageVisibleText } from '../services/browserRenderer';

// innerText needs a real browser. playwright-chromium downloads one on install
// (CI included); skip rather than fail where that download is missing.
const hasChromium = existsSync(chromium.executablePath());

const PAGE_WITH_BANNERS = `
  <main><h1>Trending topics</h1><p>Higgsfield creative suite</p></main>
  <div id="onetrust-consent-sdk" style="display: block"><p>We use cookies to personalize content</p></div>
  <div role="dialog"><p>Subscribe to our newsletter</p></div>
`;

describe.skipIf(!hasChromium)('readPageVisibleText', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('leaves consent banners and dialogs out of the visible text', async () => {
    const page = await browser.newPage();
    await page.setContent(PAGE_WITH_BANNERS);

    const text = await readPageVisibleText(page);

    expect(text).toContain('Higgsfield creative suite');
    expect(text).not.toContain('We use cookies');
    expect(text).not.toContain('Subscribe to our newsletter');
    await page.close();
  });

  it('returns empty text instead of failing when the page can no longer be read', async () => {
    // A client-side navigation or a crash can destroy the page after the HTML
    // was captured; that must not throw away an otherwise finished render.
    const page = await browser.newPage();
    await page.setContent(PAGE_WITH_BANNERS);
    await page.close();

    await expect(readPageVisibleText(page)).resolves.toBe('');
  });

  it('leaves the page showing its banners afterwards', async () => {
    const page = await browser.newPage();
    await page.setContent(PAGE_WITH_BANNERS);

    await readPageVisibleText(page);

    expect(await page.evaluate(() => document.body.innerText)).toContain('We use cookies');
    await page.close();
  });
});
