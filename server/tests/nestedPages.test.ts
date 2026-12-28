import { describe, expect, it, vi } from 'vitest';
import TurndownService from 'turndown';
import { TextBudget } from '../utils/boundedText';
import { loadHtml } from '../utils/htmlDepth';
import { evaluateAssertion } from '../services/findings/assertions';
import { analyzeSchemaMarkup } from '../services/schemaService';
import { calculateReadabilityMetrics } from '../services/analysisService';
import { tokenizeWords } from '../services/textRepetitionService';
import { computeContentSignals } from '../workers/analysis/contentSignals';
import { convertHtmlToMarkdown, extractReadableContent } from '../workers/analysis/htmlProcessing';
import { toMarkdown } from '../workers/analysis/pageSteps';
import { extractQuotesFromHTML } from '../workers/analysis/quoteExtractor';
import { extractStatisticsFromHTML } from '../workers/analysis/statisticsExtractor';
import { extractFallbackText } from '../workers/analysis/mainText';
import { countChecksPerTurn } from './helpers/eventLoopBlock';
import { expectLinearGrowth, expectSameWork, fastest, nested } from './helpers/growth';

vi.mock('../db', () => ({ db: {}, pool: {} }));
// The text extractor is not running: the page goes to the fallback.
vi.mock('../services/extractorService', () => ({
  extractContent: vi.fn(async () => ({ success: false, error: 'not running' })),
}));

// These tests compare run times and repeat each run. A slow machine needs more than the usual 10 s.
vi.setConfig({ testTimeout: 60_000 });

const URL = 'https://a.test/page';
const signals = (html: string) => computeContentSignals('Some text.', html, URL);
const WORDS = 'Acme sells red bikes. '.repeat(2_000);

/**
 * Characters that `work` reads through a TextBudget, and the most reads in one
 * turn. Only a read with a limit above `long` characters counts for the turn.
 */
async function countReads(work: () => Promise<unknown>, long = 0) {
  const { read } = TextBudget.prototype;
  let characters = 0;
  const { checks, mostPerTurn } = await countChecksPerTurn((spend) => {
    let reads = 0;
    vi.spyOn(TextBudget.prototype, 'read').mockImplementation(function (this: TextBudget, ...args) {
      const text = read.apply(this, args);
      characters += text.length;
      if ((args[1] ?? Infinity) > long) spend(String(reads++));
      return text;
    });
    return work();
  });
  vi.restoreAllMocks();
  return { characters, reads: checks, mostPerTurn };
}

describe('nested pages stay fast', () => {
  it('lists: each word is read once, not once per level', () =>
    expectSameWork((depth) => nested('<ul><li>', depth, WORDS), signals));

  it.each(['<div>', '<blockquote>', '<q>', '<div class="quote">'])(
    'quotes in %s: other work runs between them',
    async (open) => {
      const { characters, mostPerTurn } = await countReads(
        () => extractQuotesFromHTML(nested(open, 300, WORDS)),
        5_000,
      );
      expect(characters).toBeLessThan(75_000_000);
      expect(mostPerTurn).toBeLessThanOrEqual(3); // an element and the ones next to it
    },
  );

  it('quotes: a text of opening smart quotes', async () => {
    const page = (mark: string) => nested('<p>', 1, `${mark} `.repeat(1_000_000));
    const straight = await fastest(() => page('"'), extractQuotesFromHTML);
    const smart = await fastest(() => page('\u201c'), extractQuotesFromHTML);
    expect(smart).toBeLessThan((straight + 5) * 4);
  });

  it('readability: a long word of many parts', () =>
    expectLinearGrowth((n) => 'a-'.repeat(n), calculateReadabilityMetrics, 10_000));

  it('Markdown: long runs of whitespace in attributes are made shorter', async () => {
    const work = vi.spyOn(TurndownService.prototype, 'turndown');
    const run = ' '.repeat(30_000);
    const markdown = await convertHtmlToMarkdown(
      `<a href="/a" title="b${run}c">x</a><img alt="d${run}e" src="f">`,
    );
    expect(String(work.mock.calls[0][0]).length).toBeLessThan(1_000);
    expect(markdown).toMatch(/b\s{100}c.*d\s{100}e/);
    work.mockRestore();
  });

  it('repetition: a word that is mostly dashes', () =>
    expectLinearGrowth((n) => `a${'-'.repeat(n)}b`, tokenizeWords, 20_000));

  it('statistics: the text read from tables has a limit', async () => {
    const page = nested('<table><tr><td>', 300, WORDS);
    const { characters, mostPerTurn } = await countReads(() => extractStatisticsFromHTML(page));
    expect(characters).toBeLessThanOrEqual(20_000_000);
    expect(mostPerTurn).toBeLessThanOrEqual(3);
  });

  it('typed elements: the vocabulary above them is looked up once', () =>
    expectSameWork(
      (depth) => nested('<div>', depth, '<b typeof="Person">a</b>'.repeat(20_000)),
      (html) => analyzeSchemaMarkup(URL, html),
    ));

  it('fallback text: a page in forms is read once, not once per level', () =>
    expectSameWork(
      (depth) => nested('<article>', depth, `<form>${WORDS}</form>`),
      (html) => extractFallbackText(html),
    ));

  it('fallback text: nested main elements give their text once', async () => {
    const html = nested('<main>', 400, WORDS);
    const { text, _extractionMethod } = await extractReadableContent(html, URL);
    expect(_extractionMethod).toBe('basic-fallback');
    expect(text.length).toBeLessThanOrEqual(html.length);
    expect(text).toContain('Acme sells red bikes.');
  });

  it.each([
    ['quotes around many lines', '<blockquote>', '<pre>', 'a\n'],
    ['lists around many lines', '<ul><li>', '<pre>', 'a\n'],
    ['elements around many words', '<div>'.repeat(6), '<p>', 'a b '],
  ])('Markdown: %s give the plain text', async (_name, open, block, line) => {
    const page = nested(open, 100, block + line.repeat(200_000));
    const work = vi.spyOn(TurndownService.prototype, 'turndown');
    await expect(toMarkdown(page)).rejects.toThrow('too deep and too large');
    expect(work).not.toHaveBeenCalled();
    const markdown = await convertHtmlToMarkdown(page);
    expect(markdown).toMatch(/^a (a|b) a/);
    work.mockRestore();
  });

  it.each([' ', '\n', '\u00a0', ' <!-- -->', '<b> </b>', '<br>'])(
    'Markdown: a long run of %j is made shorter',
    async (space) => {
      const work = vi.spyOn(TurndownService.prototype, 'turndown');
      const runLength = async (n: number) => {
        work.mockClear();
        await toMarkdown(`<pre>a${space.repeat(n)}z</pre>`);
        const $ = loadHtml(String(work.mock.calls[0][0]));
        return $('pre').text().length - 2 + $('br').length * 3;
      };
      expect(await runLength(300)).toBeGreaterThanOrEqual(300);
      expect(await runLength(30_000)).toBeLessThanOrEqual(100);
      work.mockRestore();
    },
  );

  it('sections: other work runs between them, and the text read has a limit', async () => {
    const page = nested('<h2>x</h2><div>', 300, 'x'.repeat(200_000));
    const { characters, mostPerTurn } = await countReads(() => signals(page), 50_000);
    expect(characters).toBeLessThan(11_000_000); // 60,000,000 without the limit
    expect(mostPerTurn).toBe(1);
  });
});

describe('JSON-LD with very many items', () => {
  const page = (n: number) =>
    `<script type="application/ld+json">[${'{"@type":"Article"},'.repeat(n)}{"@type":"Person"}]</script>`;

  it('schema analysis reads the first 2,000 items', async () => {
    expect((await analyzeSchemaMarkup(URL, page(1_000))).total_schemas_count).toBe(1_001);
    const long = await analyzeSchemaMarkup(URL, page(5_000));
    expect(long.total_schemas_count).toBe(2_000);
    expect(long.schema_types_found).toEqual(['Article']);
  });

  it('the check for a type reads all items', () => {
    const graph = `<script type="application/ld+json">{"@graph":[${'{"@type":"Article"},'.repeat(200_000)}{"@type":"Person"}]}</script>`;
    const check = evaluateAssertion(
      { check: 'jsonld_has_type', url: URL, type: 'Person', requiredProps: [] },
      { pages: { [URL]: { status: 200, finalUrl: URL, html: graph } } },
    );
    expect(check.passed).toBe(true);
  });
});

describe('computeContentSignals on nested lists', () => {
  it('counts the words of an inner list again, as before', async () => {
    const list = (inner: string) => `<ul><li>one two ${inner}</li></ul>`;
    const { structuralSignals } = await computeContentSignals(
      'word '.repeat(100),
      list(list('three')),
      URL,
    );
    // Outer list: one two one two three. Inner list: one two three. "threeone" is one word.
    expect(structuralSignals.table_list_density).toBe(7);
  });

  it('keeps the repeated headings and the jumps between levels', async () => {
    const { structuralSignals } = await signals(
      '<h1>Bikes</h1><h2>Red</h2><h4>Red</h4><h2>Blue</h2>',
    );
    expect(structuralSignals.heading_hierarchy_violations).toBe(1);
    expect(structuralSignals.duplicate_headings).toEqual(['red']);
  });

  it('does not call two headings the same because they start the same', async () => {
    const start = 'Red bikes '.repeat(5_001);
    const { structuralSignals } = await signals(`<h2>${start}one</h2><h2>${start}two</h2>`);
    expect(structuralSignals.duplicate_heading_count).toBe(0);
  });
});

describe('the Readability fallback', () => {
  const head =
    '<meta name="author" content="Jo Do"><meta property="article:published_time" content="2026-01-02">' +
    '<meta property="article:modified_time" content="2026-03-04">';
  const article = (n: number) =>
    `<!doctype html><html><head><title>T</title>${head}</head><body><article>\n${'<p>A paragraph of a page, with text.</p>\n'.repeat(n)}</article></body></html>`;
  const DATES = { publishedDate: '2026-01-02', lastUpdatedDate: '2026-03-04' };

  it('reads an article whose paragraphs are on separate lines', async () => {
    const result = await extractReadableContent(article(2_600), URL);
    expect(result).toMatchObject({
      ...DATES,
      author: 'Jo Do',
      _extractionMethod: 'readability-emergency',
    });
  });

  it.each([
    ['very wide', article(5_001)],
    ['very deep', article(1).replace('<p>', `${'<div>'.repeat(400)}${WORDS.repeat(5)}<p>`)],
  ])('takes the main text of a %s page and keeps its dates', async (_name, html) => {
    const result = await extractReadableContent(html, URL);
    expect(result).toMatchObject({ ...DATES, _extractionMethod: 'basic-fallback' });
  });
});
