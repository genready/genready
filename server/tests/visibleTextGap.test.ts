import { describe, it, expect } from 'vitest';
import { calculateVisibleTextGap } from '../workers/analysis/visibleTextGap';

describe('calculateVisibleTextGap', () => {
  it('reports the share of visible words that only appear after JavaScript runs', () => {
    const staticHtml = `<html><head><title>Trending topics</title></head><body>
      <nav><a href="/">Home</a> <a href="/pricing">Pricing</a></nav>
      <h1>Trending topics</h1>
      <div id="grid"></div>
    </body></html>`;
    const visibleText = [
      'Home Pricing',
      'Trending topics',
      'Higgsfield creative suite for generating videos',
      'Mitti Labs reduces methane emissions from rice farming',
    ].join('\n');

    // 2 + 2 visible words are in the raw HTML; the two card lines (6 + 8 words) are not.
    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 78,
      missingWords: 14,
      visibleWords: 18,
    });
  });

  it('reports 0% for server-rendered content in minified HTML', () => {
    // No whitespace between tags, as React and Next.js emit it: "Starter" and
    // "Agency" must not merge into one word just because their tags touch.
    const staticHtml =
      '<html><body><h1>Pricing plans</h1><p>Start free, upgrade when you need more scans.</p>' +
      '<ul><li>Starter</li><li>Agency</li></ul></body></html>';
    const visibleText =
      'Pricing plans\nStart free, upgrade when you need more scans.\nStarter\nAgency';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 0,
      missingWords: 0,
      visibleWords: 12,
    });
  });

  it('counts a line as present when most of its meaningful words are in the raw HTML', () => {
    const staticHtml = '<p>Our analyzer checks robots, sitemaps and schema markup</p>';
    // "llms" and "files" are new, but 4 of the 6 meaningful words are in the raw HTML.
    const visibleText = 'Our analyzer checks robots, sitemaps and llms files';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 0,
      missingWords: 0,
      visibleWords: 8,
    });
  });

  it('does not let short filler words make a JavaScript-only line look present', () => {
    // "the", "of", "and", "its" appear in the footer, but the line's real words do not.
    const staticHtml = '<nav>Home</nav><footer>Terms of the site and its rules</footer>';
    const visibleText = 'Home\nThe history of the company and its founders';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 89,
      missingWords: 8,
      visibleWords: 9,
    });
  });

  it('ignores lines repeated on the rendered page, such as cloned carousel slides', () => {
    const staticHtml = '<div class="slide">Rated 4.9 by marketing agencies</div>';
    const slide = 'Rated 4.9 by marketing agencies';
    const visibleText = [slide, slide, slide].join('\n');

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 0,
      missingWords: 0,
      visibleWords: 12,
    });
  });

  it('decodes named and numeric HTML entities in the raw HTML', () => {
    const staticHtml = '<h2>Caf&eacute;</h2><h3>Men&#252;</h3>';
    const visibleText = 'Café\nMenü';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 0,
      missingWords: 0,
      visibleWords: 2,
    });
  });

  it('matches words that inline markup splits in the raw HTML', () => {
    // innerText reads these as one word; the raw HTML has a tag in the middle.
    const staticHtml = '<h1>Gen<span>Ready</span></h1><p>人工智能<a href="/x">搜索</a>引擎</p>';
    const visibleText = 'GenReady\n人工智能搜索引擎';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 0,
      missingWords: 0,
      visibleWords: 2,
    });
  });

  it('keeps words in touching inline elements apart, as a flex navigation shows them', () => {
    const staticHtml = '<nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav>';
    const visibleText = 'Home\nPricing';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 0,
      missingWords: 0,
      visibleWords: 2,
    });
  });

  it('ignores case changes made by CSS text-transform', () => {
    const staticHtml = '<h2>Pricing plans</h2>';
    const visibleText = 'PRICING PLANS';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 0,
      missingWords: 0,
      visibleWords: 2,
    });
  });

  it('does not treat text inside scripts as readable by crawlers', () => {
    // Content that only exists as JSON for the client bundle is invisible to a
    // crawler that does not run JavaScript.
    const staticHtml =
      '<div id="root"></div><script>window.__DATA__={"title":"Higgsfield creative suite"}</script>';
    const visibleText = 'Higgsfield creative suite';

    expect(calculateVisibleTextGap({ visibleText, staticHtml })).toEqual({
      missingPercent: 100,
      missingWords: 3,
      visibleWords: 3,
    });
  });

  it('returns null when the rendered page shows no words', () => {
    expect(
      calculateVisibleTextGap({ visibleText: '  \n — | © \n', staticHtml: '<p>Hello there</p>' }),
    ).toBeNull();
  });
});
