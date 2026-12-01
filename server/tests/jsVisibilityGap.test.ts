import { describe, it, expect } from 'vitest';
import { calculateJsVisibilityGap, looksLikeJsShell } from '../workers/analysis/jsVisibilityGap';

describe('looksLikeJsShell', () => {
  // An app root with no known framework id, as Vite, Flutter and in-house builds ship it.
  const shell =
    '<html><body><div id="main"></div><script src="/assets/main.4f2a.js"></script></body></html>';

  it('flags a page with almost no text that loads a script', () => {
    expect(looksLikeJsShell(shell, 1)).toBe(true);
  });

  it('flags a page whose only code is an inline or module script', () => {
    const moduleScript = '<div id="main"></div><script type="module">boot()</script>';
    const inlineScript = '<div id="main"></div><script>boot()</script>';
    expect(looksLikeJsShell(moduleScript, 1)).toBe(true);
    expect(looksLikeJsShell(inlineScript, 1)).toBe(true);
  });

  it('does not flag a thin page whose scripts are only data', () => {
    const jsonLd =
      '<p>Coming soon</p><script type="application/ld+json">{"@type":"Thing"}</script>';
    expect(looksLikeJsShell(jsonLd, 2)).toBe(false);
  });

  it('does not flag a thin page with no scripts at all', () => {
    expect(looksLikeJsShell('<p>Coming soon</p>', 2)).toBe(false);
  });

  it('does not flag a page with substantial text in its raw HTML', () => {
    expect(looksLikeJsShell(shell, 200)).toBe(false);
  });
});

describe('calculateJsVisibilityGap', () => {
  it('returns correct gap for article page with real gap', () => {
    const result = calculateJsVisibilityGap({
      isJavascriptRendered: true,
      staticReadabilityWordCount: 500,
      renderedReadabilityWordCount: 1000,
      renderedWordCount: 1000,
      renderedWithBrowser: true,
      rawStaticSnippet: 'some snippet text',
      detectedFramework: 'Next.js',
      rawStaticWordCount: 2000,
      rawRenderedWordCount: 3000,
      pageType: null,
    });

    expect(result).not.toBeNull();
    expect(result!.missingPercent).toBe(50);
    expect(result!.rawStaticWordCount).toBe(2000);
    expect(result!.rawRenderedWordCount).toBe(3000);
    expect(result!.pageType).toBeNull();
    expect(result!.severity).toBe('medium');
  });

  it('returns correct data for listing page with no gap', () => {
    const result = calculateJsVisibilityGap({
      isJavascriptRendered: true,
      staticReadabilityWordCount: 150,
      renderedReadabilityWordCount: 150,
      renderedWordCount: 150,
      renderedWithBrowser: true,
      rawStaticSnippet: 'listing items here',
      detectedFramework: 'Next.js',
      rawStaticWordCount: 2700,
      rawRenderedWordCount: 2700,
      pageType: 'CollectionPage',
    });

    expect(result).not.toBeNull();
    expect(result!.missingPercent).toBe(0);
    expect(result!.severity).toBe('low');
    expect(result!.rawStaticWordCount).toBe(2700);
    expect(result!.rawRenderedWordCount).toBe(2700);
    expect(result!.pageType).toBe('CollectionPage');
  });

  it('returns null for non-JS page', () => {
    const result = calculateJsVisibilityGap({
      isJavascriptRendered: false,
      staticReadabilityWordCount: 500,
      renderedReadabilityWordCount: 500,
      renderedWordCount: null,
      renderedWithBrowser: false,
      rawStaticSnippet: 'static content',
      detectedFramework: null,
      rawStaticWordCount: 800,
      rawRenderedWordCount: 0,
      pageType: null,
    });

    expect(result).toBeNull();
  });

  it('returns severity unknown when Playwright is disabled', () => {
    const result = calculateJsVisibilityGap({
      isJavascriptRendered: true,
      staticReadabilityWordCount: 200,
      renderedReadabilityWordCount: 200,
      renderedWordCount: null,
      renderedWithBrowser: false,
      browserRenderError: 'PLAYWRIGHT_DISABLED',
      rawStaticSnippet: 'some content',
      detectedFramework: 'React',
      rawStaticWordCount: 500,
      rawRenderedWordCount: null,
      pageType: null,
    });

    expect(result).not.toBeNull();
    expect(result!.severity).toBe('unknown');
    expect(result!.missingPercent).toBeNull();
    expect(result!.renderedWordCount).toBeNull();
    expect(result!.playwrightDisabled).toBe(true);
    expect(result!.rawStaticWordCount).toBe(500);
    expect(result!.rawRenderedWordCount).toBeNull();
  });

  describe('with a visible-text gap', () => {
    // A card grid the article extractor skips on both sides: 150 words either way.
    const extractorBlind = {
      isJavascriptRendered: true,
      staticReadabilityWordCount: 150,
      renderedReadabilityWordCount: 150,
      renderedWordCount: 2933,
      renderedWithBrowser: true,
      rawStaticSnippet: 'Trending Ai Topics',
      detectedFramework: 'Next.js',
      rawStaticWordCount: 673,
      rawRenderedWordCount: 2933,
      pageType: 'HomePage',
    };

    it('reports the visible-text gap when the extractor misses the JavaScript-only content', () => {
      const result = calculateJsVisibilityGap({
        ...extractorBlind,
        visibleTextGap: { missingPercent: 81, missingWords: 1964, visibleWords: 2424 },
      });

      expect(result).toMatchObject({
        missingPercent: 81,
        severity: 'critical',
        extractorMissingPercent: 0,
        visibleTextMissingPercent: 81,
      });
    });

    it('counts what each crawler sees on the visible text, so Fast never exceeds Deep', () => {
      // aibusinesssummit.com, 2026-11-28: the extractor kept 979 words of the raw
      // HTML and 117 of the rendered page, so the report said Deep Crawlers see
      // fewer words than Fast Crawlers.
      const result = calculateJsVisibilityGap({
        ...extractorBlind,
        staticReadabilityWordCount: 979,
        renderedReadabilityWordCount: 117,
        visibleTextGap: { missingPercent: 29, missingWords: 470, visibleWords: 1620 },
      });

      expect(result).toMatchObject({
        staticWordCount: 1150,
        renderedWordCount: 1620,
        missingPercent: 29,
        extractorMissingPercent: 0,
      });
    });

    it('reports the visible-text gap even when the extractor gap is higher', () => {
      // laseo.co, 2026-11-28: the render added 8 words to the markup, yet the
      // extractor kept 132 words of one page and 274 of the other: a 52% gap.
      const result = calculateJsVisibilityGap({
        ...extractorBlind,
        staticReadabilityWordCount: 500,
        renderedReadabilityWordCount: 1000,
        visibleTextGap: { missingPercent: 10, missingWords: 120, visibleWords: 1200 },
      });

      expect(result).toMatchObject({
        staticWordCount: 1080,
        renderedWordCount: 1200,
        missingPercent: 10,
        severity: 'low',
        extractorMissingPercent: 50,
        visibleTextMissingPercent: 10,
      });
    });

    describe('a page that replaces its content', () => {
      // aibusinesssummit.com, 2026-11-29: crawlers read 979 words of old event
      // bios that visitors never see; visitors see a sales page that is 84%
      // missing from the raw HTML.
      const replaced = {
        ...extractorBlind,
        visibleTextGap: { missingPercent: 84, missingWords: 349, visibleWords: 417 },
        hiddenRawText: { rawWords: 979, hiddenWords: 931, hiddenPercent: 95 },
      };

      it('is flagged with what crawlers read that visitors never see', () => {
        expect(calculateJsVisibilityGap(replaced)?.contentReplaced).toEqual({
          rawWords: 979,
          hiddenWords: 931,
        });
      });

      it('is not flagged when visitors see most of the raw text', () => {
        const result = calculateJsVisibilityGap({
          ...replaced,
          hiddenRawText: { rawWords: 979, hiddenWords: 300, hiddenPercent: 31 },
        });
        expect(result?.contentReplaced).toBeNull();
      });

      it('is not flagged when most of what visitors see is in the raw HTML', () => {
        const result = calculateJsVisibilityGap({
          ...replaced,
          visibleTextGap: { missingPercent: 30, missingWords: 125, visibleWords: 417 },
        });
        expect(result?.contentReplaced).toBeNull();
      });

      it('is not flagged when the raw HTML has too little main text to replace', () => {
        const result = calculateJsVisibilityGap({
          ...replaced,
          hiddenRawText: { rawWords: 60, hiddenWords: 60, hiddenPercent: 100 },
        });
        expect(result?.contentReplaced).toBeNull();
      });
    });

    it('uses the extractor gap alone when there is no visible-text gap', () => {
      const result = calculateJsVisibilityGap({
        ...extractorBlind,
        staticReadabilityWordCount: 500,
        renderedReadabilityWordCount: 1000,
        visibleTextGap: null,
      });

      expect(result).toMatchObject({
        staticWordCount: 500,
        renderedWordCount: 1000,
        missingPercent: 50,
        visibleTextMissingPercent: null,
      });
    });
  });
});
