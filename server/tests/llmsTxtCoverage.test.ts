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
    const body =
      '# X\n- [Home](https://x.com/)\n- [Pricing](https://x.com/pricing/)\n- [Gone](https://x.com/removed)\n';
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

  it('passes when all top pages are covered and nothing is stale', async () => {
    const body = [
      '[a](https://x.com/)',
      '[b](https://x.com/pricing)',
      '[c](https://x.com/product/p1)',
      '[d](https://x.com/blog/a)',
    ].join('\n');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({
        'https://x.com/llms.txt': body,
        'https://x.com/llms-full.txt': 'full',
      }),
    });
    expect(result.status).toBe('pass');
    expect(result.fullVariantPresent).toBe(true);
    expect(result.topPagesMissing).toEqual([]);
  });

  it('dedupes the same URL listed with different formatting', async () => {
    // Same page (pricing) listed twice: with and without trailing slash
    const body = [
      '[home](https://x.com/)',
      '[pricing-no-slash](https://x.com/pricing)',
      '[pricing-with-slash](https://x.com/pricing/)',
    ].join('\n');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
    });
    // listedCount should be 2 (unique normalized URLs: / and /pricing)
    // matchedCount should be 2 (both / and /pricing are in discovered)
    // staleEntries should be empty (all listed URLs match discovered)
    expect(result.listedCount).toBe(2);
    expect(result.matchedCount).toBe(2);
    expect(result.staleEntries).toEqual([]);
    expect(result.status).toBe('warn'); // product page missing
  });
});
