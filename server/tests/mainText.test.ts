import { describe, it, expect } from 'vitest';
import { extractMainText } from '../workers/analysis/mainText';

const ARTICLE_PAGE = `<html><body>
  <header><a href="/">Home</a> <a href="/tools">Tools</a></header>
  <nav><a href="/a">Alpha</a> <a href="/b">Beta</a></nav>
  <article>
    <header><h1>Best meeting assistants</h1></header>
    <p>Otter transcribes meetings and writes summaries.</p>
  </article>
  <aside>Related posts list</aside>
  <form><input name="email"> Subscribe now</form>
  <div id="cookie-banner">We use cookies</div>
  <footer>Terms Privacy</footer>
</body></html>`;

const words = (n: number, prefix: string) =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(' ');

describe('extractMainText', () => {
  it("removes the page's chrome and keeps the article, with its own header", () => {
    const main = extractMainText(ARTICLE_PAGE);

    expect(main.text).toBe(
      'Best meeting assistants Otter transcribes meetings and writes summaries.',
    );
    expect(main.wordCount).toBe(9);
  });

  it('returns the HTML of what it kept, for markdown conversion', () => {
    const main = extractMainText(ARTICLE_PAGE);

    expect(main.html).toContain('<p>Otter transcribes meetings and writes summaries.</p>');
    expect(main.html).not.toContain('<nav');
  });

  it('removes chrome marked with ARIA roles or hidden', () => {
    const html = `<body>
      <div role="banner">Brand banner</div>
      <div role="navigation">Menu links</div>
      <p>Visible story text</p>
      <div aria-hidden="true">Decorative words</div>
      <div hidden>Hidden words</div>
      <div role="contentinfo">Copyright line</div>
    </body>`;

    expect(extractMainText(html).text).toBe('Visible story text');
  });

  it('uses <main> when it holds enough text to stand on its own', () => {
    const html = `<body><main><p>${words(60, 'm')}</p></main><div>Outside promo text</div></body>`;

    const main = extractMainText(html);

    expect(main.wordCount).toBe(60);
    expect(main.text).not.toContain('Outside promo');
  });

  it('falls back to the body when <main> is nearly empty', () => {
    const html = `<body><main><p>Tiny main</p></main><div>${words(60, 'b')}</div></body>`;

    expect(extractMainText(html).wordCount).toBe(62);
  });

  it('keeps words in touching elements apart and decodes entities', () => {
    const html =
      '<body><ul><li>Starter</li><li>Agency</li></ul><p>Caf&eacute; &amp; bistro</p></body>';

    const main = extractMainText(html);

    expect(main.text).toBe('Starter Agency Café & bistro');
    expect(main.wordCount).toBe(5);
  });

  it("keeps an article's own header but drops other headers and footers, even inside <main>", () => {
    const html = `<body><main>
      <header><h2>Subscribe to our newsletter</h2></header>
      <article><header><h1>Review title</h1></header><p>Card text</p></article>
      <section><p>Section text</p><footer>Related links</footer></section>
    </main></body>`;

    expect(extractMainText(html).text).toBe('Review title Card text Section text');
  });
});
