import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { SCREENSHOT_CLEANUP_JS } from '../services/screenshotCleanup';

function run(body: string) {
  const dom = new JSDOM(
    `<!doctype html><html><body style="overflow:hidden">${body}</body></html>`,
    {
      runScripts: 'outside-only',
    },
  );
  dom.window.eval(SCREENSHOT_CLEANUP_JS);
  return dom.window.document;
}

describe('screenshot cleanup script', () => {
  it('removes known consent containers and keeps the article', () => {
    const doc = run(
      '<div id="onetrust-consent-sdk">We value your privacy</div><div class="qc-cmp2-container">x</div><main><h1>Easy pancakes</h1></main>',
    );
    expect(doc.getElementById('onetrust-consent-sdk')).toBeNull();
    expect(doc.querySelector('.qc-cmp2-container')).toBeNull();
    expect(doc.querySelector('h1')?.textContent).toBe('Easy pancakes');
  });

  it('removes a fixed modal dialog', () => {
    const doc = run(
      '<div role="dialog" aria-modal="true" style="position:fixed;z-index:9999">Support us</div><p>news</p>',
    );
    expect(doc.querySelector('[role=dialog]')).toBeNull();
    expect(doc.querySelector('p')).not.toBeNull();
  });

  it('keeps an ordinary sticky header', () => {
    const doc = run('<header style="position:sticky;top:0;z-index:10">Site nav</header>');
    expect(doc.querySelector('header')).not.toBeNull();
  });

  it('lets the page scroll again', () => {
    const doc = run('<p>x</p>');
    expect(doc.body.style.getPropertyValue('overflow')).toBe('auto');
  });
});
