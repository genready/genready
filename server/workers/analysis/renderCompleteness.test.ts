import { describe, it, expect } from 'vitest';
import { rawWordCount, renderShowedThePage } from './renderCompleteness';

describe('did the render show the page?', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
  const showed = (visibleText: string, rawStaticWordCount: number, rawRenderedWordCount = 0) =>
    renderShowedThePage({ visibleText, rawStaticWordCount, rawRenderedWordCount });

  it('yes, when the browser keeps the text the server sent', () => {
    expect(showed(words(849), 849)).toBe(true);
  });

  it('yes, when the browser adds text: that is the JavaScript gap itself', () => {
    expect(showed(words(66), 12)).toBe(true);
  });

  it('no, when the page crashed to an error screen (returnmytime.com, vibecodeapp.com on 2026-11-15)', () => {
    expect(showed('Application error: a client-side exception has occurred', 849)).toBe(false);
    expect(showed(words(16), 943)).toBe(false);
  });

  it('yes, when the page replaces its text with a shorter page (aibusinesssummit.com on 2026-11-29)', () => {
    // The raw HTML held the old event page, 1,447 words; the browser showed a
    // 417-word replay sales page in its place.
    expect(showed(words(417), 1447, 420)).toBe(true);
  });

  it('yes, for a short page whose raw HTML is shorter still', () => {
    expect(showed(words(40), 12)).toBe(true);
  });

  it('no, when a short render shows a bot check or an error, whatever the raw HTML', () => {
    const challenge = `Just a moment... Checking your browser before accessing the site. ${words(60)}`;
    expect(showed(challenge, 30)).toBe(false);
    expect(
      showed(`Access denied. You don't have permission to access this page. ${words(80)}`, 20),
    ).toBe(false);
  });

  it('yes, when a long page merely mentions an error', () => {
    expect(showed(`How to fix "Access denied" errors in IIS. ${words(400)}`, 300)).toBe(true);
  });

  it('falls back to the markup counts when the visible text could not be read', () => {
    expect(showed('', 1000, 700)).toBe(true);
    expect(showed('', 1000, 499)).toBe(false);
  });

  it('has nothing to compare when the raw HTML has no text', () => {
    expect(showed('', 0, 0)).toBe(true);
  });
});

describe('rawWordCount', () => {
  it('counts the words of the markup, without script and style', () => {
    const html =
      '<html><head><style>p { color: red }</style><script>var hidden = "not counted";</script></head>' +
      '<body><h1>Application error</h1><p>client side exception</p></body></html>';
    expect(rawWordCount(html)).toBe(5);
  });
});
