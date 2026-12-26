import { afterEach, vi, describe, it, expect } from 'vitest';

// The checks fetch the homepage and the listed links when a test does not
// pass its own fetcher. Without this mock those requests went to the real
// x.com on every run (23 connections), and the result depended on the network.
vi.mock('../utils/fetchWithTimeout', () => ({
  fetchWithTimeout: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
}));
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { computeSiteChecks } from '../services/siteChecks';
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
      fetchPage: async () => ({ text: '<h1>Home</h1>', headers: {} }),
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
      // "Gone" is dead, and stale is now a verified claim, so say so rather
      // than leaving the check to a real request.
      checkUrl: async (url) => url !== 'https://x.com/removed',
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

  it.each([
    ['fails', async () => Promise.reject(new Error('Request timeout'))],
    ['has no answer', async () => null],
  ])('gives no answer when there is no file at the root and the homepage %s', async (_n, page) => {
    const run = computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({}),
      fetchPage: page,
    });
    await expect(run).rejects.toThrow('homepage');
  });

  it('still reads a file at the root when the homepage fetch fails', async () => {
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

// ── "Stale" means the URL does not resolve ──────────────────────────────────

/**
 * A listed URL absent from `discovered` used to be reported as stale. But
 * `discovered` is whatever discovery reached: with no sitemap it is a link
 * crawl capped at 500 pages and depth 3, so a larger site had its live URLs
 * named as dead links to delete. And a markdown-only companion — the pattern
 * the llms.txt spec encourages — has no HTML twin to match by construction.
 *
 * So the check now verifies a candidate before calling it stale, and treats
 * anything it could not confirm as unverified rather than dead.
 */

/** Reports every URL as live except the ones named. */
function checker(dead: string[] = [], failing: string[] = []) {
  return async (url: string) => {
    if (failing.includes(url)) throw new Error('network');
    return !dead.includes(url);
  };
}

const withEntries = (...urls: string[]) =>
  [
    '# X',
    '',
    '> X is a widget shop.',
    '',
    '## Pages',
    '',
    ...urls.map((u) => `- [E](${u}): e`),
  ].join('\n');

describe('an llms.txt that could not be read', () => {
  type Answer = number | string | Error;
  /** Answers by path. The homepage is there, and any other path gives 404. */
  const answer = (byPath: Record<string, Answer>) =>
    vi.mocked(fetchWithTimeout).mockImplementation(async (url) => {
      const answers: Record<string, Answer> = { '/': '<h1>Home</h1>', ...byPath };
      const a = answers[new URL(String(url)).pathname] ?? 404;
      if (a instanceof Error) throw a;
      return typeof a === 'number'
        ? new Response('', { status: a })
        : new Response(a, { headers: { 'content-type': 'text/plain' } });
    });
  const check = async () =>
    (await computeSiteChecks({ hostname: 'x.com', robotsTxt: null, discovered: [], pages: [] }))
      .llmsTxt;

  afterEach(() => {
    vi.mocked(fetchWithTimeout).mockImplementation(async () => {
      throw new Error('no network in tests');
    });
  });

  it.each([429, 500, 503, new Error('Request timeout'), new Error('socket hang up')])(
    'gives no answer for %s',
    async (failure) => {
      answer({ '/llms.txt': failure });
      expect(await check()).toEqual({ status: 'error' });
    },
  );

  it.each([401, 403, 404, 410])('is missing for HTTP %s', async (status) => {
    answer({ '/llms.txt': status });
    expect(await check()).toMatchObject({ status: 'fail', present: false });
  });

  it.each([403, 503, new Error('Request timeout'), '<html><title>Just a moment...</title></html>'])(
    'gives no answer when there is no file at the root and the homepage gives %s',
    async (homepage) => {
      answer({ '/': homepage });
      expect(await check()).toEqual({ status: 'error' });
    },
  );

  it('is missing when the site answers with a web page', async () => {
    vi.mocked(fetchWithTimeout).mockImplementation(
      async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    );
    expect(await check()).toMatchObject({ status: 'fail', present: false });
  });

  it('gives no answer when the file that the homepage names could not be read', async () => {
    answer({ '/': '<link rel="describedby" href="/docs/llms.txt">', '/docs/llms.txt': 503 });
    expect(await check()).toEqual({ status: 'error' });
  });

  it('reads the file on the second attempt', async () => {
    answer({ '/llms.txt': CONFORMANT });
    const file = vi.mocked(fetchWithTimeout).getMockImplementation()!;
    let failed = false;
    vi.mocked(fetchWithTimeout).mockImplementation(async (url, ...rest) => {
      if (!failed && String(url).endsWith('/llms.txt')) {
        failed = true;
        return new Response('', { status: 503 });
      }
      return file(url, ...rest);
    });
    expect(await check()).toMatchObject({ present: true });
  });

  it('keeps the answer about llms.txt when only llms-full.txt could not be read', async () => {
    answer({ '/llms.txt': CONFORMANT, '/llms-full.txt': 503 });
    expect(await check()).toMatchObject({ present: true, fullVariantPresent: false });
  });
});

describe('stale entries are verified, not inferred', () => {
  it('does not call a live page stale just because discovery never reached it', async () => {
    const body = withEntries('https://x.com/', 'https://x.com/deep/unreached-page');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker(),
    });
    expect(result.staleEntries).toEqual([]);
  });

  it('still reports a URL that genuinely does not resolve', async () => {
    const body = withEntries('https://x.com/', 'https://x.com/removed');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker(['https://x.com/removed']),
    });
    expect(result.staleEntries).toEqual(['https://x.com/removed']);
    expect(result.status).toBe('warn');
  });

  it('does not check a URL that already matches a discovered page', async () => {
    const seen: string[] = [];
    const body = withEntries('https://x.com/', 'https://x.com/pricing');
    await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: async (url) => {
        seen.push(url);
        return true;
      },
    });
    expect(seen).toEqual([]);
  });

  it('reports a candidate it could not verify as unverified, not stale', async () => {
    const body = withEntries('https://x.com/', 'https://x.com/maybe');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker([], ['https://x.com/maybe']),
    });
    expect(result.staleEntries).toEqual([]);
    expect(result.unverifiedEntries).toContain('https://x.com/maybe');
  });

  it('an unverified candidate alone does not warn', async () => {
    // Only the unconfirmed entry is in play here: every discovered top page
    // is listed, so nothing else can raise the status.
    const body = withEntries(
      'https://x.com/',
      'https://x.com/pricing',
      'https://x.com/product/p1',
      'https://x.com/maybe',
    );
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker([], ['https://x.com/maybe']),
    });
    expect(result.staleEntries).toEqual([]);
    expect(result.unverifiedEntries).toEqual(['https://x.com/maybe']);
    expect(result.status).toBe('pass');
  });

  it('bounds how many URLs it will check', async () => {
    const many = Array.from({ length: 40 }, (_, i) => `https://x.com/p${i}`);
    let calls = 0;
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': withEntries(...many) }),
      checkUrl: async () => {
        calls++;
        return true;
      },
    });
    expect(calls).toBeLessThanOrEqual(10);
    // Everything it had no budget to check is unverified, never stale.
    expect(result.staleEntries).toEqual([]);
  });

  it('still reports a malformed entry without a network check', async () => {
    const seen: string[] = [];
    const body = withEntries('https://x.com/', 'http://[bad');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: async (url) => {
        seen.push(url);
        return true;
      },
    });
    expect(result.staleEntries.length).toBeGreaterThan(0);
    expect(seen).toEqual([]);
  });

  it('never checks or flags an off-site link', async () => {
    const seen: string[] = [];
    const body = withEntries('https://x.com/', 'https://other.example/reference');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: async (url) => {
        seen.push(url);
        return true;
      },
    });
    expect(result.staleEntries).toEqual([]);
    expect(seen).toEqual([]);
    expect(result.externalLinkCount).toBe(1);
  });
});

describe('markdown companions and path casing', () => {
  it('does not call a markdown-only resource stale when it resolves', async () => {
    // The spec encourages publishing markdown versions. One with no HTML twin
    // can never match a discovered page, which is not the same as being dead.
    const body = withEntries('https://x.com/', 'https://x.com/llms/api-reference.md');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker(),
    });
    expect(result.staleEntries).toEqual([]);
  });

  it('does report a markdown companion that 404s', async () => {
    const body = withEntries('https://x.com/', 'https://x.com/llms/gone.md');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker(['https://x.com/llms/gone.md']),
    });
    expect(result.staleEntries).toEqual(['https://x.com/llms/gone.md']);
  });

  it('still matches a markdown link to the page it mirrors', async () => {
    const body = withEntries('https://x.com/pricing.md');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker(),
    });
    expect(result.matchedCount).toBe(1);
    expect(result.staleEntries).toEqual([]);
  });

  it('matches a discovered page whose path differs only in casing', async () => {
    const body = withEntries('https://x.com/Blog/A');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': body }),
      checkUrl: checker(),
    });
    expect(result.matchedCount).toBe(1);
    expect(result.staleEntries).toEqual([]);
  });
});

describe('relative links in llms.txt', () => {
  it('resolves them against the file, so they are not reported as dead', async () => {
    const file = [
      '# X',
      '> X is a widget shop.',
      '## Pages',
      '- [Pricing](/pricing.md): What things cost',
      '- [Widget](/product/p1): Our flagship widget',
    ].join('\n');
    const result = await computeLlmsTxtCoverage({
      hostname: 'x.com',
      discovered,
      fetchText: fetcher({ 'https://x.com/llms.txt': file }),
      fetchPage: async () => null,
      checkUrl: async () => false,
    });
    expect(result.staleEntries).toEqual([]);
    expect(result.matchedCount).toBe(2);
  });
});
