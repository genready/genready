import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Site discovery and curation against robots.txt, from the start of a run to its stored row. */
const h = vi.hoisted(() => ({
  robotsTxt: '' as string | null,
  homepage: null as string | null,
  homepageUrl: null as string | null,
  sitemap: null as string | null,
  /** The server gave no answer about the sitemap. */
  sitemapUnread: false,
  sitemapRequests: [] as string[],
  pageRequests: [] as string[],
  row: {} as Record<string, any>,
  insertedPages: [] as { url: string }[],
  /** Called with the URL of each robots.txt check. */
  onCheck: null as ((url: string) => void) | null,
}));

vi.mock('../db', () => {
  const domain = { id: 'd1', userId: 'u1', hostname: 'shop.test' };
  const rows = (table: any) => (table === h.row.domainsTable ? [domain] : [h.row.run]);
  const db = {
    select: () => ({
      from: (table: any) => {
        const q: any = {
          where: () => q,
          // The previous complete run: none.
          orderBy: () => ({ limit: async () => [] }),
          then: (ok: any, no: any) => Promise.resolve(rows(table)).then(ok, no),
        };
        return q;
      },
    }),
    insert: () => ({
      values: (v: any) => {
        if (Array.isArray(v)) {
          h.insertedPages = v;
          return Promise.resolve();
        }
        h.row.run = { id: 'sa1', ...v };
        return { returning: async () => [h.row.run] };
      },
    }),
    update: () => ({
      set: (v: any) => ({
        where: async () => {
          h.row.run = { ...h.row.run, ...v };
        },
      }),
    }),
    delete: () => ({ where: async () => undefined }),
  };
  return { db };
});
vi.mock('robots-parser', async (original) => {
  const { default: parse } = await original<{ default: typeof robotsParser }>();
  return {
    default: (...args: Parameters<typeof robotsParser>) => {
      const robots = parse(...args);
      const isAllowed = robots.isAllowed.bind(robots);
      robots.isAllowed = (url, name) => {
        h.onCheck?.(url);
        return isAllowed(url, name);
      };
      return robots;
    },
  };
});
vi.mock('../services/siteAnalysis/applyAutoCuration', () => ({ applyAutoCuration: vi.fn() }));
vi.mock('../services/browserRenderer', () => ({
  renderWithBrowser: vi.fn(async () => ({ html: '' })),
}));
vi.mock('../utils/crawlFetchers', () => ({
  fetchRobotsTxt: vi.fn(async () => ({
    content: h.robotsTxt,
    status: h.robotsTxt === null ? 'error' : 'success',
  })),
  fetchSitemap: vi.fn(async (_host: string, url: string) => {
    h.sitemapRequests.push(url);
    if (h.sitemapUnread) return { content: null, status: 'error' };
    return { content: h.sitemap, status: h.sitemap ? 'success' : 'not_found' };
  }),
}));
vi.mock('../services/siteAnalysis/fetchPageText', () => ({
  fetchPageText: vi.fn(async (url: string) => {
    h.pageRequests.push(url);
    if (/feed|rss|atom/.test(url)) return null;
    const isHome = url === 'https://shop.test/';
    if (isHome && h.homepage) return { text: h.homepage, contentType: 'text/html', url };
    return {
      text: `<html><body><h1>Shop</h1><p>${'Real words. '.repeat(80)}</p></body></html>`,
      contentType: 'text/html',
      url: (isHome && h.homepageUrl) || url,
    };
  }),
}));

import type robotsParser from 'robots-parser';
import { domains } from '@shared/schemas/domains';
import { clusterSections } from '../services/sectionClusterer';
import {
  startDiscovery,
  submitCuration,
  submitSectionCuration,
} from '../services/siteAnalysisService';
import {
  ROBOTS_BLOCKED_MESSAGE,
  ROBOTS_UNCHECKED_MESSAGE,
  SITEMAP_BLOCKED_MESSAGE,
} from '../utils/crawlerRobots';
import { countChecksPerTurn, largeRobotsTxt, longPaths } from './helpers/eventLoopBlock';
import { hostCache } from '../utils/hostCache';

const sitemapOf = (...paths: string[]) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths
    .map((p) => `<url><loc>https://www.shop.test${p}</loc></url>`)
    .join('')}</urlset>`;

async function discover(seedUrls: string[] = []) {
  await startDiscovery('u1', 'd1', { seedUrls });
  await vi.waitFor(() => expect(h.row.run.status).not.toBe('discovering'), {
    timeout: 20_000,
  });
  return h.row.run;
}
const foundUrls = () => (h.row.run.discoveredUrls ?? []).map((d: { url: string }) => d.url);

beforeEach(() => {
  h.robotsTxt = '';
  h.homepage = null;
  h.homepageUrl = null;
  h.sitemap = null;
  h.sitemapUnread = false;
  h.sitemapRequests = [];
  h.pageRequests = [];
  h.insertedPages = [];
  h.onCheck = null;
  h.row = { domainsTable: domains };
});

describe('site discovery and robots.txt', () => {
  it('says that the site blocks us, and requests no page', async () => {
    h.robotsTxt = 'User-agent: GenReadyBot\nDisallow: /';
    const run = await discover();
    expect(run).toMatchObject({ status: 'failed', errorMessage: ROBOTS_BLOCKED_MESSAGE });
    expect(h.pageRequests).toEqual([]);
    expect(h.sitemapRequests).toEqual([]);
  });

  it('does the same when robots.txt names a sitemap', async () => {
    h.robotsTxt =
      'User-agent: GenReadyBot\nDisallow: /\n\nSitemap: https://www.shop.test/sitemap.xml';
    h.sitemap = sitemapOf('/', '/a');
    const run = await discover(['https://shop.test/a']);
    expect(run).toMatchObject({ status: 'failed', errorMessage: ROBOTS_BLOCKED_MESSAGE });
    expect(h.pageRequests).toEqual([]);
  });

  it('keeps the other message for a site that allows us but has no pages', async () => {
    const { fetchPageText } = await import('../services/siteAnalysis/fetchPageText');
    vi.mocked(fetchPageText).mockResolvedValueOnce(null);
    const run = await discover();
    expect(run.status).toBe('failed');
    expect(run.errorMessage).toMatch(/^Could not discover any pages.*could not read the homepage/);
  });

  it('gives the true reason when the sitemap is blocked and the homepage cannot be read', async () => {
    h.robotsTxt = 'User-agent: GenReadyBot\nDisallow: /shop/';
    h.sitemap = sitemapOf('/shop/a', '/shop/b');
    const { fetchPageText } = await import('../services/siteAnalysis/fetchPageText');
    vi.mocked(fetchPageText).mockResolvedValueOnce(null);
    const run = await discover();
    expect(run).toMatchObject({ status: 'failed', errorMessage: SITEMAP_BLOCKED_MESSAGE });
  });

  it('says that the site blocks us when the homepage redirects to a blocked page', async () => {
    h.robotsTxt = 'User-agent: GenReadyBot\nDisallow: /home';
    h.homepageUrl = 'https://www.shop.test/home';
    const run = await discover();
    expect(run).toMatchObject({ status: 'failed', errorMessage: ROBOTS_BLOCKED_MESSAGE });
  });

  it('says that the homepage could not be read when our own limits left out the sitemap', async () => {
    h.robotsTxt = largeRobotsTxt(3_000);
    h.sitemap = sitemapOf(...longPaths(3));
    const { fetchPageText } = await import('../services/siteAnalysis/fetchPageText');
    vi.mocked(fetchPageText).mockResolvedValueOnce(null);
    const run = await discover();
    expect(run.status).toBe('failed');
    expect(run.errorMessage).toContain('could not read the homepage');
  });

  it.each([0, 3])(
    'reads an allowed homepage whatever the sitemap holds (%i blocked pages first)',
    async (blocked) => {
      h.robotsTxt = `${largeRobotsTxt(3_000)}\nDisallow: /private/`;
      const listed = Array.from({ length: blocked }, (_, i) => `/private/${i}`);
      h.sitemap = sitemapOf(...listed, ...longPaths(2));
      const run = await discover();
      expect(run.status).toBe('awaiting_curation');
      expect(foundUrls()).toEqual(['https://shop.test/']);
      expect(run.errorMessage).toMatch(/^We could not check .* sitemap .* in time/);
    },
  );

  it('says that the sitemap could not be read when the request for it failed', async () => {
    h.sitemapUnread = true;
    const run = await discover();
    expect(run.errorMessage).toBe('Sitemap could not be read; discovered 1 pages via link crawl.');
  });

  it.each([
    ['is missing', '', null, /^Sitemap missing;/],
    ['is blocked', 'User-agent: *\nDisallow: /sitemap.xml', '/a', /^robots\.txt .* the sitemap/],
    [
      'has only blocked pages',
      'User-agent: *\nDisallow: /p/',
      '/p/a',
      /^robots\.txt .* pages of the sitemap/,
    ],
  ])('says why it followed links when the sitemap %s', async (_name, robotsTxt, path, text) => {
    h.robotsTxt = robotsTxt;
    h.sitemap = path && sitemapOf(path);
    const run = await discover();
    expect(run.status).toBe('awaiting_curation');
    expect(run.errorMessage).toMatch(text);
    expect(run.errorMessage).toContain('discovered 1 pages via link crawl');
  });

  it('reads the homepage when a long list used up the time for checks', async () => {
    h.robotsTxt = 'User-agent: *\nDisallow: /private/';
    h.sitemap = sitemapOf(...Array.from({ length: 20 }, (_, i) => `/private/${i}`), '/a');
    // A clock on which each check takes 2 s.
    let clock = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 2_000));
    const run = await discover();
    now.mockRestore();
    expect(run.status).toBe('awaiting_curation');
    expect(foundUrls()).toEqual(['https://shop.test/']);
  });

  it('says that there was no time when the homepage leads to a page we could not check', async () => {
    h.robotsTxt = largeRobotsTxt(3_000);
    h.homepageUrl = `https://www.shop.test${longPaths(1)[0]}`;
    const run = await discover();
    expect(run).toMatchObject({ status: 'failed', errorMessage: ROBOTS_UNCHECKED_MESSAGE });
  });

  /** A discovery where each check of a URL with `part` takes long. */
  const checksOf = (part: string, seeds?: string[]) =>
    countChecksPerTurn(async (spend) => {
      h.onCheck = (url) => {
        if (url.includes(part)) spend(url);
      };
      await discover(seeds);
    });

  it('gives other work regular turns while it checks feeds', async () => {
    h.robotsTxt = 'User-agent: *\nDisallow: /feeds/';
    h.sitemap = sitemapOf('/', '/c');
    h.homepage = `<html><head>${Array.from(
      { length: 50 },
      (_, i) => `<link rel="alternate" type="application/rss+xml" href="/feeds/${i}">`,
    ).join('')}</head></html>`;
    expect(await checksOf('/feeds/')).toEqual({ checks: 50, mostPerTurn: 1 });
    expect(h.row.run.status).toBe('awaiting_curation');
  });

  it('gives other work regular turns while it checks the added pages', async () => {
    h.sitemap = sitemapOf('/', '/c');
    const seeds = Array.from({ length: 60 }, (_, i) => `https://shop.test/seeds/${i}`);
    expect(await checksOf('/seeds/', seeds)).toEqual({ checks: 60, mostPerTurn: 1 });
    expect(foundUrls()).toHaveLength(62);
  });

  it('leaves out blocked sitemap pages, seeds and feeds, and keeps the rest', async () => {
    h.robotsTxt = 'User-agent: GenReadyBot\nDisallow: /private/\nDisallow: /feed';
    h.sitemap = sitemapOf('/', '/a', '/private/b');
    const run = await discover(['https://shop.test/private/seed', 'https://shop.test/seed']);
    expect(run.status).toBe('awaiting_curation');
    expect(foundUrls()).toEqual([
      'https://www.shop.test/',
      'https://www.shop.test/a',
      'https://shop.test/seed',
    ]);
    const blocked = h.pageRequests.filter((u) => /\/private\/|test\/feed/.test(u));
    expect(blocked).toEqual([]);
    expect(h.pageRequests).toContain('https://shop.test/rss');
  });

  it('keeps every sitemap page when robots.txt cannot be read, as before', async () => {
    h.robotsTxt = null;
    h.sitemap = sitemapOf('/', '/a', '/private/b');
    await discover();
    expect(foundUrls()).toHaveLength(3);
  });

  it('reads robots.txt again for a new run, so a corrected file counts', async () => {
    hostCache.set('shop.test', 'robots.txt', 'User-agent: *\nDisallow: /', 'success');
    await discover();
    expect(hostCache.get('shop.test', 'robots.txt')).toBeNull();
  });

  it('does not add a blocked homepage to the pages of a run', async () => {
    h.robotsTxt =
      'User-agent: GenReadyBot\nDisallow: /\nAllow: /blog/\nSitemap: https://shop.test/map.xml';
    h.sitemap = sitemapOf('/', '/blog/one');
    await discover();
    expect(foundUrls()).toEqual(['https://www.shop.test/blog/one']);
    expect(h.pageRequests).not.toContain('https://shop.test/');

    h.row.run.sections = null;
    await submitCuration('sa1', 'u1', ['https://www.shop.test/blog/one'], 10);
    expect(h.insertedPages.map((p) => p.url)).toEqual(['https://www.shop.test/blog/one']);
  });

  it('refuses a run with no page to scan', async () => {
    h.robotsTxt =
      'User-agent: GenReadyBot\nDisallow: /\nAllow: /blog/\nSitemap: https://shop.test/map.xml';
    h.sitemap = sitemapOf('/blog/one');
    await discover();
    h.row.run.sections = null;
    await expect(submitCuration('sa1', 'u1', ['https://other.test/'], 10)).rejects.toThrow(
      'No page to scan',
    );
    expect(h.row.run.status).toBe('awaiting_curation');

    const [section] = clusterSections(h.row.run.discoveredUrls);
    h.row.run.sections = [{ signature: section.signature }];
    await expect(
      submitSectionCuration('sa1', 'u1', [{ signature: section.signature, sampleSize: 0 }], [], 10),
    ).rejects.toThrow('No page to scan');
  });

  it('still adds an allowed homepage that the sitemap does not list', async () => {
    h.sitemap = sitemapOf('/blog/one');
    await discover();
    h.row.run.sections = null;
    await submitCuration('sa1', 'u1', ['https://www.shop.test/blog/one'], 10);
    expect(h.insertedPages.map((p) => p.url)).toContain('https://shop.test/');
  });
});
