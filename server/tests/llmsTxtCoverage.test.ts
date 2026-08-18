import { describe, it, expect } from 'vitest';
import { computeLlmsTxtCoverage } from '../services/siteChecks/llmsTxtCoverage';

const discovered = [
  { url: 'https://x.com/', pageType: 'homepage' },
  { url: 'https://x.com/pricing', pageType: 'landing' },
  { url: 'https://x.com/blog/a', pageType: 'blog_post' },
  { url: 'https://x.com/product/p1', pageType: 'product' },
];

function fetcher(map: Record<string, string | null>) {
  return async (url: string) => map[url] ?? null;
}

/** A spec-conformant file covering every discovered page. */
const CONFORMANT = [
  '# X',
  '',
  '> X is a widget shop.',
  '',
  '## Pages',
  '',
  '- [Home](https://x.com/index.md): The homepage',
  '- [Pricing](https://x.com/pricing.md): What things cost',
  '- [Widget one](https://x.com/product/p1.md): Our flagship widget',
  '- [Blog post](https://x.com/blog/a.md): A post',
].join('\n');

describe('computeLlmsTxtCoverage', () => {
  it('reports missing llms.txt as fail', async () => {
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({}),
    });
    expect(result.status).toBe('fail');
    expect(result.present).toBe(false);
    expect(result.listedCount).toBe(0);
  });

  it('matches listed markdown links against discovered pages', async () => {
    const body = [
      '# X',
      '',
      '> X is a widget shop.',
      '',
      '## Pages',
      '',
      '- [Home](https://x.com/): The homepage',
      '- [Pricing](https://x.com/pricing/): What things cost',
      '- [Gone](https://x.com/removed): A page that no longer exists',
    ].join('\n');

    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
    });

    expect(result.present).toBe(true);
    expect(result.listedCount).toBe(3);
    expect(result.matchedCount).toBe(2); // trailing slash normalized
    expect(result.staleEntries).toEqual(['https://x.com/removed']);
    // homepage + pricing covered; product page missing from llms.txt
    expect(result.topPagesMissing).toEqual(['https://x.com/product/p1']);
    expect(result.status).toBe('warn');
  });

  it('passes when a conformant file covers every top page', async () => {
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({
        'https://x.com/llms.txt': CONFORMANT,
        'https://x.com/llms-full.txt': 'full',
      }),
    });

    expect(result.status).toBe('pass');
    expect(result.fullVariantPresent).toBe(true);
    expect(result.topPagesMissing).toEqual([]);
    expect(result.conformance?.level).toBe('exemplary');
  });

  it('does not treat off-site links as stale', async () => {
    // The spec names linking out as a reason llms.txt beats sitemap.xml, so an
    // external link is a feature of a good file, never a stale entry.
    const body = [
      '# X',
      '',
      '> X is a widget shop.',
      '',
      '## Pages',
      '',
      '- [Home](https://x.com/index.md): The homepage',
      '- [Pricing](https://x.com/pricing.md): What things cost',
      '- [Widget one](https://x.com/product/p1.md): Our flagship widget',
      '',
      '## Background',
      '',
      '- [Widget standard](https://standards.example.org/widgets.md): The spec we implement',
      '- [Supplier docs](https://supplier.example.net/api.md): How our supplier works',
    ].join('\n');

    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
    });

    expect(result.staleEntries).toEqual([]);
    expect(result.externalLinkCount).toBe(2);
    expect(result.status).toBe('pass');
  });

  it('treats www and apex as the same site when classifying links', async () => {
    const body = [
      '# X',
      '',
      '> X is a widget shop.',
      '',
      '## Pages',
      '',
      '- [Home](https://www.x.com/): The homepage',
      '- [Pricing](https://www.x.com/pricing): What things cost',
      '- [Widget one](https://www.x.com/product/p1): Our flagship widget',
    ].join('\n');

    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
    });

    expect(result.externalLinkCount).toBe(0);
    expect(result.matchedCount).toBe(3);
    expect(result.staleEntries).toEqual([]);
  });

  it('dedupes the same URL listed with different formatting', async () => {
    const body = [
      '# X',
      '',
      '> X is a widget shop.',
      '',
      '## Pages',
      '',
      '- [home](https://x.com/): a',
      '- [pricing-no-slash](https://x.com/pricing): b',
      '- [pricing-with-slash](https://x.com/pricing/): c',
    ].join('\n');

    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
    });

    expect(result.listedCount).toBe(2);
    expect(result.matchedCount).toBe(2);
    expect(result.staleEntries).toEqual([]);
    expect(result.status).toBe('warn'); // product page still missing
  });

  it('fails a file that is present but malformed', async () => {
    // No H1 and no file lists: an agent cannot use this.
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': 'just some prose about the site' }),
    });

    expect(result.present).toBe(true);
    expect(result.status).toBe('fail');
    expect(result.conformance?.level).toBe('malformed');
    expect(result.conformance?.findings.map((f) => f.code)).toContain('missing-h1');
  });

  it('still counts bare URLs for coverage when the file is malformed', async () => {
    const body = ['https://x.com/', 'https://x.com/pricing', 'https://x.com/product/p1'].join('\n');

    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
    });

    expect(result.listedCount).toBe(3);
    expect(result.matchedCount).toBe(3);
    expect(result.conformance?.level).toBe('malformed');
    expect(result.status).toBe('fail');
  });

  it('follows a describedby link when there is no llms.txt at the root', async () => {
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/docs/llms.txt': CONFORMANT }),
      fetchPage: async () => ({
        text: '<html><head><link rel="describedby" href="/docs/llms.txt"></head></html>',
        headers: {},
      }),
    });

    expect(result.present).toBe(true);
    expect(result.sourceUrl).toBe('https://x.com/docs/llms.txt');
    expect(result.discovery?.describedByLink).toBe(true);
  });

  it('records the v2 discovery link relations', async () => {
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': CONFORMANT }),
      fetchPage: async () => ({
        text: '',
        headers: { link: '</index.md>; rel="alternate"; type="text/markdown"' },
      }),
    });

    expect(result.discovery?.markdownAlternateLink).toBe(true);
    expect(result.discovery?.describedByLink).toBe(false);
    expect(result.sourceUrl).toBe('https://x.com/llms.txt');
  });

  it('surfaces structure counts for scoring', async () => {
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': CONFORMANT }),
    });

    expect(result.structure).toMatchObject({
      hasTitle: true,
      hasSummary: true,
      sectionCount: 1,
      linkCount: 4,
      linksWithNotes: 4,
      markdownLinkCount: 4,
    });
  });

  it('never throws when the homepage fetch fails', async () => {
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': CONFORMANT }),
      fetchPage: async () => {
        throw new Error('network down');
      },
    });

    expect(result.present).toBe(true);
    expect(result.discovery).toEqual({ describedByLink: false, markdownAlternateLink: false });
  });
});
