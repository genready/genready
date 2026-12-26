import { describe, expect, it, vi } from 'vitest';
import { detectPaywall } from '../services/crawlabilityAnalysis';
import { classifyByHtml } from '../services/pageTypeDetector';
import { analyzeInvisibleChars } from '../services/invisibleCharService';
import { loadHtml } from '../utils/htmlDepth';
import { computeContentSignals } from '../workers/analysis/contentSignals';
import {
  extractReadableContent,
  sanitizeRawHtmlForExtractionAsCheerio,
} from '../workers/analysis/htmlProcessing';
import { extractFallbackText, extractMainText } from '../workers/analysis/mainText';
import { extractQuotesFromHTML } from '../workers/analysis/quoteExtractor';
import { extractStatisticsFromHTML } from '../workers/analysis/statisticsExtractor';
import { expectLinearGrowth, many } from './helpers/growth';

vi.mock('../db', () => ({ db: {}, pool: {} }));
// The text extractor is not running: the page goes to the fallback.
vi.mock('../services/extractorService', () => ({
  extractContent: vi.fn(async () => ({ success: false, error: 'not running' })),
}));

// These tests compare run times and repeat each run. A slow machine needs more than the usual 10 s.
vi.setConfig({ testTimeout: 60_000 });

const URL = 'https://a.test/page';
const page = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
const text = (i: number) => `A quote text that is unique, number ${i}`;

const link = (i: number) => `<a href="https://b.test/${i}"></a>`;
const form = () => '<form><header>x</header></form>';
const nav = () => '<nav>x</nav>';
const script = () => '<script type="application/ld+json">{}</script>';

describe('wide pages stay fast', () => {
  it.each<[string, (i: number) => string, (html: string) => unknown]>([
    ['computeContentSignals', link, (html) => computeContentSignals('Some text.', html, URL)],
    ['detectPaywall', nav, (html) => detectPaywall(loadHtml(html))],
    ['classifyByHtml', script, (html) => classifyByHtml(html, URL, 'a.test')],
    ['analyzeInvisibleChars', script, (html) => analyzeInvisibleChars(html)],
    ['extractMainText', nav, (html) => extractMainText(html)],
    ['extractFallbackText', form, (html) => extractFallbackText(html)],
    ['sanitizeRawHtml', script, (html) => sanitizeRawHtmlForExtractionAsCheerio(html)],
  ])('%s', (_name, part, read) =>
    expectLinearGrowth((n) => page(`<main>${many(n, part)}</main>${many(n, part)}`), read),
  );

  it.each([
    ['q elements', (i: number) => `<q>${text(i)}</q>`],
    ['elements with a quote class', (i: number) => `<b class="quote">${text(i)}</b>`],
    ['quoted paragraphs', (i: number) => `<p>"${text(i)} of it, in full."</p>`],
  ])('quotes: %s', (_name, part) =>
    expectLinearGrowth((n) => page(many(n, part)), extractQuotesFromHTML, 1_000),
  );

  it('statistics: a table with many header cells', () =>
    expectLinearGrowth(
      (n) => page(`<table><tr>${many(n, (i) => `<th>${i} ab</th>`)}</tr></table>`),
      extractStatisticsFromHTML,
    ));
});

describe('the Readability fallback', () => {
  const article = (n: number) =>
    page(`<article><h1>Title</h1>${many(n, (i) => `<p>Paragraph ${i} of a page, with text.</p>`)}`);

  it('reads a normal page, and takes the main text of a very wide one', async () => {
    const normal = await extractReadableContent(article(50), URL);
    expect(normal._extractionMethod).toBe('readability-emergency');
    const wide = await extractReadableContent(article(5_001), URL);
    expect(wide._extractionMethod).toBe('basic-fallback');
    expect(wide.text).toContain('Paragraph 5000 of a page');
  });
});

describe('extractStatisticsFromHTML on tables', () => {
  it('keeps one entry for the same cell under the same headers, and both under others', async () => {
    const table = (head: string) =>
      `<table><tr><th>${head}</th></tr><tr><td>Version 12345 of it</td></tr></table>`;
    const tabular = async (html: string) =>
      (await extractStatisticsFromHTML(html)).filter((s) => s.type === 'tabular');
    expect(await tabular(table('Release') + table('RELEASE'))).toHaveLength(1);
    const both = await tabular(table('Release') + table('Build'));
    expect(both.map((s) => s.context)).toEqual([
      'Release: Version 12345 of it',
      'Build: Version 12345 of it',
    ]);
  });
});
