import { describe, it, expect } from 'vitest';
import { calculateJsVisibilityGap } from '../workers/analysis/jsVisibilityGap';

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
});
