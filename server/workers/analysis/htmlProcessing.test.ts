import { describe, it, expect, vi } from 'vitest';

// The trafilatura sidecar is down, so extraction falls back to Readability.
vi.mock('../../services/extractorService', () => ({
  extractContent: async () => ({ success: false, error: 'sidecar down' }),
}));

import { detectPageErrors } from './errorDetection';
import { extractReadableContent } from './htmlProcessing';

describe('extractReadableContent fallback', () => {
  it('uses Readability on a normal page', async () => {
    const html = `<html><body><article><h1>Bikes</h1><p>${'Acme sells red bikes in Paris. '.repeat(20)}</p></article></body></html>`;
    const result = await extractReadableContent(html, 'https://example.test/');
    expect(result._extractionMethod).toBe('readability-emergency');
    expect(result.text).toContain('Acme sells red bikes');
  });

  it('uses Readability on a page with halves of character pairs', async () => {
    const html = `<html><body><article><h1>Bikes</h1><p>${'Acme sells red bikes in Paris. '.repeat(20)}\ude00\ude00</p></article></body></html>`;
    const result = await extractReadableContent(html, 'https://example.test/');
    expect(result._extractionMethod).toBe('readability-emergency');
    expect(result.text).toContain('in Paris. \ufffd\ufffd');
  });

  it('skips Readability (JSDOM has no limits) on a page the bounded parser cut', async () => {
    // Each <i> makes the parser reopen every earlier one: n squared elements.
    const html = `${Array.from({ length: 20_000 }, (_, i) => `<div><i a=${i}></div>`).join('')}x`;
    const start = performance.now();
    const result = await extractReadableContent(html, 'https://example.test/');
    // Before the fix the worker crashed after 216 s. A CI runner took 8.1 s
    // on 2026-12-06, so the budget leaves room for a slow runner and still
    // catches the hang.
    expect(performance.now() - start).toBeLessThan(30_000);
    expect(result._extractionMethod).toBe('basic-fallback');
  }, 60_000);

  describe('on a page that is too large for Readability', () => {
    // More child elements in one element than Readability can read.
    const tooWide = (body: string) =>
      `<nav>Menu words</nav>${body}<div>${'<br>'.repeat(5_001)}</div>`;
    const read = async (body: string, open = '<body>') => {
      const html = `<html><head><title>Shop</title></head>${open}${tooWide(body)}</body></html>`;
      const result = await extractReadableContent(html, 'https://example.test/');
      expect(result._extractionMethod).toBe('basic-fallback');
      return result;
    };
    const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean).length;
    const TEN_WORDS = 'one two three four five six seven eight nine ten ';

    it('reads the text of articles inside the main element once', async () => {
      const post = (_: unknown, i: number) =>
        `<article>Post ${i} ${TEN_WORDS.repeat(20)}</article>`;
      const { text } = await read(`<main>${Array.from({ length: 40 }, post).join('')}</main>`);
      expect(wordsOf(text)).toBe(40 * 202);
    });

    it('reads text that is not in paragraphs', async () => {
      const { text } = await read(
        `<p>${TEN_WORDS.repeat(2)}</p><dl><dt>Term</dt><dd>${TEN_WORDS.repeat(20)}</dd></dl>`,
      );
      expect(wordsOf(text)).toBe(221);
      expect(text).not.toContain('Menu words');
    });

    it('gives the HTML of the same text, so the report has its Markdown', async () => {
      const { cleanedHtml } = await read(`<h2>Parts</h2><p>${TEN_WORDS.repeat(10)}</p>`);
      expect(cleanedHtml).toContain('<h2>Parts</h2>');
      expect(cleanedHtml).not.toContain('Menu words');
    });

    // Main text leaves out forms and cookie notices. Here they hold the whole page.
    it.each([
      ['in one form', '<body>', '<form id="aspnetForm">', '</form>'],
      ['in a body with a cookie class', '<body class="cookies-not-set">', '<div>', '</div>'],
    ])('reads a page with all its text %s', async (_name, open, start, end) => {
      const article = `<article><header><h1>Bike guide</h1></header><p>${TEN_WORDS.repeat(20)}</p></article>`;
      const page = `<script>var hidden = 1;</script><footer>Legal words</footer>${article}`;
      const { text, cleanedHtml } = await read(`${start}${page}${end}`, open);
      expect(text).toBe(`Bike guide ${TEN_WORDS.repeat(20).trim()}`);
      expect(cleanedHtml).toContain('<h1>Bike guide</h1>');
    });

    it('still finds no text on an empty page', async () => {
      const { text } = await read(
        '<header>Acme</header><noscript>Turn on JavaScript</noscript><div id="root"></div><footer>Legal words</footer>',
      );
      expect(text).toBe('');
      expect(detectPageErrors(200, '<html></html>', 0, text.length)).toMatchObject({
        shouldFail: true,
        errorMessage: 'No readable content was found on this page.',
      });
    });
  });
});
