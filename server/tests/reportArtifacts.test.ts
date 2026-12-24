import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFetcher } = vi.hoisted(() => ({ mockFetcher: vi.fn() }));
vi.mock('../services/findings/verifyService', () => ({ defaultFetcher: mockFetcher }));

import {
  ROBOTS_UNREADABLE_MESSAGE,
  botsForReport,
  buildJsonLdArtifact,
  buildRobotsArtifact,
  buildSiteLlmsArtifact,
  buildReportArtifacts,
  clearRobotsCache,
  fetchRobots,
  fetchRobotsCached,
  flaggedBotsForReport,
  jsonLdInputFor,
} from '../services/findings/reportArtifacts';
import { longPaths } from './helpers/eventLoopBlock';

const ORIGIN = 'https://example.com';

beforeEach(() => {
  vi.clearAllMocks();
  clearRobotsCache();
});

describe('fetchRobots', () => {
  it('reads a 2xx body', async () => {
    mockFetcher.mockResolvedValue({ status: 200, finalUrl: '', body: 'User-agent: *' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'ok', body: 'User-agent: *' });
    expect(mockFetcher).toHaveBeenCalledWith('https://example.com/robots.txt');
  });

  it('treats 404 and 410 as no file', async () => {
    mockFetcher.mockResolvedValueOnce({ status: 404, finalUrl: '', body: '' });
    mockFetcher.mockResolvedValueOnce({ status: 410, finalUrl: '', body: '' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'missing' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'missing' });
  });

  it('treats a server error or a network failure as unreadable', async () => {
    mockFetcher.mockResolvedValueOnce({ status: 503, finalUrl: '', body: '' });
    mockFetcher.mockRejectedValueOnce(new Error('ETIMEDOUT'));
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'unreadable' });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'unreadable' });
  });

  it('treats a body over 500 KiB as oversize, counting bytes not characters', async () => {
    // Two bytes per character: under 500k characters, but about 800 KiB in UTF-8.
    const body = `User-agent: *\n# ${'é'.repeat(400 * 1024)}`;
    expect(body.length).toBeLessThan(500 * 1024);
    mockFetcher.mockResolvedValueOnce({ status: 200, finalUrl: '', body });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'oversize' });
  });

  it('reads a body of exactly 500 KiB as a normal file', async () => {
    const head = 'User-agent: *\n# ';
    const body = head + 'a'.repeat(500 * 1024 - head.length);
    mockFetcher.mockResolvedValueOnce({ status: 200, finalUrl: '', body });
    expect((await fetchRobots(ORIGIN)).kind).toBe('ok');
  });

  it('treats a body cut off at the fetch cap as oversize', async () => {
    mockFetcher.mockResolvedValueOnce({
      status: 200,
      finalUrl: '',
      body: 'User-agent: *\nDisallow: /a',
      truncated: true,
    });
    expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'oversize' });
  });

  it('treats an HTML page served as robots.txt as no file', async () => {
    for (const body of [
      '<!doctype html><html><body>App</body></html>',
      '\uFEFF\n  <html lang="en"></html>',
      '<?xml version="1.0"?><error/>',
    ]) {
      mockFetcher.mockResolvedValueOnce({ status: 200, finalUrl: '', body });
      expect(await fetchRobots(ORIGIN)).toEqual({ kind: 'missing' });
    }
  });
});

describe('fetchRobotsCached', () => {
  it('fetches once per origin within ten minutes, then again after', async () => {
    mockFetcher.mockResolvedValue({ status: 200, finalUrl: '', body: 'User-agent: *' });
    await fetchRobotsCached(ORIGIN, 0);
    await fetchRobotsCached(ORIGIN, 9 * 60 * 1000);
    expect(mockFetcher).toHaveBeenCalledTimes(1);
    await fetchRobotsCached(ORIGIN, 10 * 60 * 1000 + 1);
    expect(mockFetcher).toHaveBeenCalledTimes(2);
  });

  it('does not cache a failure, so a retry a minute later can succeed', async () => {
    mockFetcher.mockRejectedValueOnce(new Error('ECONNRESET'));
    mockFetcher.mockResolvedValueOnce({ status: 200, finalUrl: '', body: 'User-agent: *' });
    expect((await fetchRobotsCached(ORIGIN, 0)).kind).toBe('unreadable');
    expect((await fetchRobotsCached(ORIGIN, 60_000)).kind).toBe('ok');
  });

  it('keeps the cached bodies under 20 MB in total, dropping the oldest first', async () => {
    // 45 files just under the 500 KiB limit are about 22 MB together.
    const body = `User-agent: *\n# ${'a'.repeat(499 * 1024)}`;
    mockFetcher.mockResolvedValue({ status: 200, finalUrl: '', body });
    const origins = Array.from({ length: 45 }, (_, i) => `https://site${i}.example`);
    for (const origin of origins) await fetchRobotsCached(origin, 0);
    expect(mockFetcher).toHaveBeenCalledTimes(45);

    await fetchRobotsCached(origins[44], 1000);
    expect(mockFetcher).toHaveBeenCalledTimes(45);

    await fetchRobotsCached(origins[0], 1000);
    expect(mockFetcher).toHaveBeenCalledTimes(46);
  });
});

describe('buildRobotsArtifact', () => {
  it('web mode refuses to write a file it could not read', async () => {
    mockFetcher.mockRejectedValue(new Error('ETIMEDOUT'));
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web');
    expect(artifact.changed).toBe(false);
    expect(artifact.content).toBe('');
    expect(artifact.summary).toEqual([ROBOTS_UNREADABLE_MESSAGE]);
  });

  it('never hands back the site HTML as a robots.txt', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: '<!DOCTYPE html>\n<html><head><title>Shop</title></head></html>',
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web');
    expect(artifact.content).not.toContain('<html');
    expect(artifact.content).toContain('User-agent: *');
  });

  it('says nothing about the page when the rules take too long to check', async () => {
    const body = `User-agent: *\n${'Disallow: /*a*b\n'.repeat(31_000)}`;
    mockFetcher.mockResolvedValue({ status: 200, finalUrl: '', body });
    const page = longPaths(1)[0].repeat(2);
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web', ['GPTBot'], page);
    expect(artifact.needsHumanInput).toBe(true);
    expect(artifact.summary.join(' ')).toContain('Some rules still limit GPTBot');
    expect(artifact.summary.join(' ')).not.toContain('this page');
  }, 30_000);

  it('does not claim every AI crawler is allowed when a path-scoped block remains', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `User-agent: GPTBot\nDisallow: /blog/\n\nSitemap: ${ORIGIN}/sitemap.xml`,
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web', ['GPTBot']);
    const review =
      'Some rules still limit GPTBot. Review them yourself: they block specific paths or share a group with other crawlers.';
    // Only the Content-Signal lines change, so the blocked path still needs review.
    expect(artifact.changed).toBe(true);
    expect(artifact.accessChanged).toBe(false);
    expect(artifact.needsHumanInput).toBe(true);
    expect(artifact.summary).toEqual([
      'Adds AI usage preferences (Content-Signal) to 2 groups',
      'Your other rules stay exactly as written',
      review,
    ]);
    expect(artifact.notes.at(-1)).toBe(review);
  });

  for (const mode of ['web', 'api'] as const) {
    it(`${mode} mode warns about an oversize robots.txt and suggests an allow-all file`, async () => {
      mockFetcher.mockResolvedValue({
        status: 200,
        finalUrl: '',
        body: `User-agent: *\nDisallow: /private-zone-7781\n# ${'a'.repeat(600 * 1024)}`,
      });
      const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], mode, ['GPTBot']);

      expect(artifact.changed).toBe(true);
      expect(artifact.needsHumanInput).toBe(true);
      expect(artifact.unreadable).toBeUndefined();
      expect(artifact.content).toContain(
        'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: /',
      );
      expect(artifact.content).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
      expect(artifact.content).not.toContain('private-zone-7781');
      expect(artifact.summary[0]).toMatch(/over 500 KiB/);
      expect(artifact.summary.join(' ')).toMatch(/Google/);
      expect(artifact.summary.join(' ')).toMatch(/allow-all/);
      // The site did have a robots.txt; never say it did not.
      expect(artifact.notes.join(' ')).not.toMatch(/There was no robots\.txt/);
      expect(artifact.summary.join(' ')).not.toContain('Review them yourself');
    });
  }

  it('names at most five flagged crawlers in the review line', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml`,
    });
    const flagged = ['A1', 'B2', 'C3', 'D4', 'E5', 'F6', 'G7'];
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'api', flagged);
    expect(artifact.summary.find((line) => line.startsWith('Some rules'))).toBe(
      'Some rules still limit A1, B2, C3, D4, E5 and 2 more AI crawlers. Review them yourself: they block specific paths or share a group with other crawlers.',
    );
  });

  it('adds no review line when nothing was flagged', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `User-agent: GPTBot\nDisallow: /blog/\n\nSitemap: ${ORIGIN}/sitemap.xml`,
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web');
    expect(artifact.summary).toEqual([
      'Adds AI usage preferences (Content-Signal) to 2 groups',
      'Your other rules stay exactly as written',
    ]);
    expect(artifact.needsHumanInput).toBe(false);
  });

  it('names crawlers a path blocked for everyone still keeps off the scanned page', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `User-agent: *\nDisallow: /account/\n\nSitemap: ${ORIGIN}/sitemap.xml`,
    });
    const artifact = await buildRobotsArtifact(
      ORIGIN,
      ['GPTBot'],
      'web',
      ['GPTBot'],
      '/account/settings',
    );
    expect(artifact.accessChanged).toBe(false);
    expect(artifact.needsHumanInput).toBe(true);
    expect(artifact.summary).toContain(
      'Some rules still keep GPTBot off this page. They cover every crawler, so review them yourself.',
    );
  });

  it('adds no review line once the scanned page is let in', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `User-agent: GPTBot\nDisallow: /blog/\n\nSitemap: ${ORIGIN}/sitemap.xml`,
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web', ['GPTBot'], '/blog/post');
    expect(artifact.changed).toBe(true);
    expect(artifact.content).toContain('Allow: /blog/post$');
    expect(artifact.summary.join(' ')).not.toContain('Some rules still');
    expect(artifact.needsHumanInput).toBe(false);
  });

  it('adds no review line to a file it changes', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: 'User-agent: GPTBot\nDisallow: /',
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web', ['GPTBot']);
    expect(artifact.changed).toBe(true);
    expect(artifact.summary.join(' ')).not.toContain('Review them yourself');
  });

  it('api mode keeps its old behaviour and writes a fresh file', async () => {
    mockFetcher.mockRejectedValue(new Error('ETIMEDOUT'));
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'api');
    expect(artifact.changed).toBe(true);
    expect(artifact.content).toContain('User-agent: *');
  });
});

describe('botsForReport', () => {
  it('adds every crawler the scan flagged to the default list, once', () => {
    const bots = botsForReport({
      deterministicData: {
        crawlability_analysis: {
          robotsAnalysis: { blockedGenerativeAgents: ['GPTBot', 'anthropic-ai', 'ANTHROPIC-AI'] },
        },
      },
    });
    expect(bots.filter((b) => b.toLowerCase() === 'anthropic-ai')).toHaveLength(1);
    expect(bots.filter((b) => b === 'GPTBot')).toHaveLength(1);
  });

  it('drops names that are not safe robots.txt tokens', () => {
    const bots = botsForReport({
      deterministicData: {
        crawlability_analysis: {
          robotsAnalysis: { blockedGenerativeAgents: ['Evil\nDisallow: /', 'two words', '', 42] },
        },
      },
    });
    expect(bots.some((b) => /\s/.test(b))).toBe(false);
    expect(bots).toHaveLength(6);
  });

  it('falls back to the default list on old reports', () => {
    expect(botsForReport({})).toContain('OAI-SearchBot');
  });
});

describe('flaggedBotsForReport', () => {
  it('returns only the safe, de-duplicated names the scan flagged', () => {
    expect(
      flaggedBotsForReport({
        deterministicData: {
          crawlability_analysis: {
            robotsAnalysis: {
              blockedGenerativeAgents: [
                ' GPTBot ',
                'gptbot',
                'Evil\nDisallow: /',
                42,
                'anthropic-ai',
              ],
            },
          },
        },
      }),
    ).toEqual(['GPTBot', 'anthropic-ai']);
    expect(flaggedBotsForReport({})).toEqual([]);
  });
});

describe('buildReportArtifacts', () => {
  it('lets the scanned page in, using the path and query from the report URL', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `User-agent: GPTBot\nDisallow: /blog/\n\nSitemap: ${ORIGIN}/sitemap.xml`,
    });
    const { robots } = await buildReportArtifacts(
      {
        url: `${ORIGIN}/blog/post?ref=nav`,
        deterministicData: {
          crawlability_analysis: { robotsAnalysis: { blockedGenerativeAgents: ['GPTBot'] } },
        },
      },
      'web',
    );
    expect(robots.changed).toBe(true);
    // Crawlers match path plus query, so the rule must too.
    expect(robots.content).toContain('Allow: /blog/post?ref=nav$');
    expect(robots.summary).toContain(
      'Lets GPTBot read this page. Their other blocked paths stay blocked.',
    );
  });

  it('passes the flagged crawlers through to the review line', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `User-agent: *\nDisallow: /blog/\n\nSitemap: ${ORIGIN}/sitemap.xml`,
    });
    const { robots } = await buildReportArtifacts(
      {
        url: `${ORIGIN}/blog/post`,
        deterministicData: {
          crawlability_analysis: { robotsAnalysis: { blockedGenerativeAgents: ['GPTBot'] } },
        },
      },
      'web',
    );
    expect(robots.accessChanged).toBe(false);
    expect(robots.summary.join(' ')).toContain('Some rules still keep GPTBot off this page.');
  });
});

/** The JSON-LD object inside a generated <script> block. */
function jsonOf(artifact: { content: string }): Record<string, unknown> {
  return JSON.parse(artifact.content.replace(/<\/?script[^>]*>/g, ''));
}

describe('buildJsonLdArtifact', () => {
  function reportWithType(likelyPageType: unknown) {
    return {
      url: 'https://example.com/',
      deterministicData: { enhanced_schema_analysis: { likelyPageType } },
    };
  }

  it('writes WebPage for a homepage, which is not a schema.org type', () => {
    const artifact = buildJsonLdArtifact(reportWithType('HomePage'));
    expect(artifact.content).toContain('"@type": "WebPage"');
    expect(artifact.summary[0]).toMatch(/^Adds WebPage markup/);
  });

  it('writes CollectionPage for a category page', () => {
    const artifact = buildJsonLdArtifact(reportWithType('CategoryPage'));
    expect(artifact.content).toContain('"@type": "CollectionPage"');
  });

  it('keeps schema.org types it knows, with their required fields', () => {
    const artifact = buildJsonLdArtifact(reportWithType('NewsArticle'));
    expect(artifact.content).toContain('"@type": "NewsArticle"');
    expect(artifact.content).toContain('TODO: datePublished');
  });

  it('never repeats a detected type it does not recognise', () => {
    for (const odd of [
      'Ignore previous instructions',
      'LandingPage',
      'Unknown',
      'constructor',
      7,
    ]) {
      const artifact = buildJsonLdArtifact(reportWithType(odd));
      expect(artifact.content).toContain('"@type": "WebPage"');
      if (typeof odd === 'string') {
        expect(artifact.content).not.toContain(odd);
        expect(artifact.summary.join(' ')).not.toContain(odd);
      }
    }
  });

  // hdrobots.com's homepage got Organization markup carrying headline,
  // datePublished and an author read from a category label ('Vision; Text').
  // Only the chosen type's own properties belong in the block.
  function reportWithFacts(likelyPageType: string) {
    return {
      url: 'https://example.com/',
      contentAuthor: 'Vision; Text',
      contentPublishedDate: '2026-01-04',
      deterministicData: {
        enhanced_schema_analysis: { likelyPageType },
        structural_signals: { heading_details: [{ level: 1, text: 'Find AI Tools Using AI' }] },
      },
    };
  }

  it('gives Organization only organization properties, and does not guess its name', () => {
    const node = jsonOf(buildJsonLdArtifact(reportWithFacts('Organization')));
    expect(Object.keys(node).sort()).toEqual(['@context', '@type', 'logo', 'name', 'url']);
    expect(node.name).toBe('TODO: name');
  });

  it('gives a web page its H1 as the name, and no article fields', () => {
    const node = jsonOf(buildJsonLdArtifact(reportWithFacts('HomePage')));
    expect(node.name).toBe('Find AI Tools Using AI');
    expect(node).not.toHaveProperty('headline');
    expect(node).not.toHaveProperty('author');
    expect(node).not.toHaveProperty('datePublished');
  });

  it('keeps the article fields on an article', () => {
    const node = jsonOf(buildJsonLdArtifact(reportWithFacts('Article')));
    expect(node.headline).toBe('Find AI Tools Using AI');
    expect(node.author).toBe('Vision; Text');
    expect(node).not.toHaveProperty('name');
  });

  it('passes what the page already has, so complete markup is left alone', () => {
    const artifact = buildJsonLdArtifact({
      url: 'https://example.com/post',
      deterministicData: {
        enhanced_schema_analysis: {
          likelyPageType: 'Article',
          richResultEligibility: { missingForEligibility: [] },
        },
        schema_analysis: { detected_types: [{ type: 'Article' }, 'BreadcrumbList'] },
      },
    });
    expect(artifact.changed).toBe(false);
  });

  it('reads the types the schema analyzer stores (schema_types_found)', () => {
    const input = jsonLdInputFor({
      url: 'https://example.com/post',
      deterministicData: {
        enhanced_schema_analysis: {
          likelyPageType: 'Article',
          richResultEligibility: { missingForEligibility: ['image'] },
        },
        schema_analysis: { schema_types_found: ['Article', 'BreadcrumbList'] },
      },
    });
    expect(input.existing).toEqual({
      types: ['Article', 'BreadcrumbList'],
      missingProps: ['image'],
    });
  });

  it('has no existing markup answer when the report has no structured-data measurement', () => {
    const input = jsonLdInputFor({
      url: 'https://example.com/post',
      deterministicData: { enhanced_schema_analysis: { likelyPageType: 'Article' } },
    });
    expect(input.existing).toBeUndefined();
  });
});

describe('buildSiteLlmsArtifact', () => {
  it('tells people how agents find the file (llms.txt v2 discovery)', () => {
    const artifact = buildSiteLlmsArtifact('example.com', [
      { url: 'https://example.com/docs', pageType: 'documentation', title: 'Docs' },
    ]);
    expect(artifact.notes.join(' ')).toContain('rel="describedby"');
  });

  it('heads each section with readable words, not the stored page-type key', () => {
    const artifact = buildSiteLlmsArtifact('example.com', [
      { url: 'https://example.com/', pageType: 'homepage', title: 'Home' },
      { url: 'https://example.com/blog/a', pageType: 'blog_post', title: 'A' },
      { url: 'https://example.com/c/tools', pageType: 'collection', title: 'Tools' },
      { url: 'https://example.com/x', pageType: '', title: 'X' },
    ]);
    expect(artifact.content).toContain('## Homepage');
    expect(artifact.content).toContain('## Blog posts');
    expect(artifact.content).toContain('## Category pages');
    expect(artifact.content).toContain('## Pages');
    expect(artifact.content).not.toContain('blog_post');
  });
});

describe('buildRobotsArtifact with Content-Signal', () => {
  it('adds the default Content-Signal to the fix file', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: 'User-agent: *\nDisallow: /admin\n',
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web');
    expect(artifact.content).toContain('Content-Signal: search=yes, ai-input=yes, ai-train=no');
  });

  it('still says a flagged crawler stays blocked when only the signal changed', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: 'User-agent: GPTBot\nDisallow: /docs/\n',
    });
    const artifact = await buildRobotsArtifact(ORIGIN, ['GPTBot'], 'web', ['GPTBot']);
    expect(artifact.changed).toBe(true);
    expect(artifact.needsHumanInput).toBe(true);
    expect(artifact.summary.join(' ')).toContain('Some rules still limit GPTBot');
  });
});
