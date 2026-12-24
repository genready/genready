import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  robots: { content: null as string | null, status: 'success' },
  pages: {} as Record<string, string>,
  fetched: [] as { url: string; at: number }[],
}));

vi.mock('../utils/crawlFetchers', () => ({ fetchRobotsTxt: vi.fn(async () => h.robots) }));
vi.mock('../services/browserRenderer', () => ({
  renderWithBrowser: vi.fn(async () => ({ html: '' })),
}));
vi.mock('../services/siteAnalysis/fetchPageText', () => ({
  fetchPageText: vi.fn(async (url: string) => {
    h.fetched.push({ url, at: Date.now() });
    const text = h.pages[url];
    return text === undefined ? null : { text, contentType: 'text/html' };
  }),
}));

import { runSpiderCrawl } from '../services/spiderCrawler';
import { GENREADY_BOT_USER_AGENT, ROBOTS_TOKENS } from '../utils/crawlerIdentity';
import { crawlerRobots, filterAllowed } from '../utils/crawlerRobots';

const HOST = 'shop.test';
const page = (...links: string[]) =>
  `<html><body><h1>Shop</h1><p>${'Real words on the page. '.repeat(40)}</p>${links
    .map((l) => `<a href="${l}">link</a>`)
    .join('')}</body></html>`;

function site(robotsTxt: string | null, status = 'success') {
  h.robots = { content: robotsTxt, status };
}
const crawl = async () => (await runSpiderCrawl({ hostname: HOST })).map((r) => r.url).sort();

beforeEach(() => {
  h.fetched = [];
  h.pages = {
    'https://shop.test/': page('/a', '/private/b'),
    'https://shop.test/a': page(),
    'https://shop.test/private/b': page(),
  };
});
afterEach(() => vi.useRealTimers());

const ALL = ['https://shop.test/', 'https://shop.test/a', 'https://shop.test/private/b'];
const PUBLIC = ALL.slice(0, 2);

describe('the site crawler and robots.txt', () => {
  it('requests no page when GenReadyBot is disallowed', async () => {
    site('User-agent: GenReadyBot\nDisallow: /');
    expect(await crawl()).toEqual([]);
    expect(h.fetched).toEqual([]);
  });

  it.each([
    ['another case', 'User-agent: genreadybot\nDisallow: /'],
    ['a version', 'User-agent: GenReadyBot/1.0\nDisallow: /'],
    ['a shared group', 'User-agent: GPTBot\nUser-agent: GenReadyBot\nDisallow: /'],
    [
      'two groups for us',
      'User-agent: GenReadyBot\nDisallow: /x\n\nUser-agent: GenReadyBot\nDisallow: /',
    ],
  ])('reads the name with %s', async (_, robotsTxt) => {
    site(robotsTxt);
    expect(await crawl()).toEqual([]);
  });

  it('crawls the rest when a part is disallowed', async () => {
    site('User-agent: GenReadyBot\nDisallow: /private/');
    expect(await crawl()).toEqual(PUBLIC);
  });

  it('follows the rules for * when no group names us', async () => {
    site('User-agent: *\nDisallow: /private/\n\nUser-agent: GPTBot\nDisallow: /');
    expect(await crawl()).toEqual(PUBLIC);
  });

  it('follows its own group and not * when both exist', async () => {
    site('User-agent: *\nDisallow: /\n\nUser-agent: GenReadyBot\nAllow: /');
    expect(await crawl()).toEqual(ALL);
  });

  it('applies the rules to links on www and http', async () => {
    site('User-agent: GenReadyBot\nDisallow: /private/');
    h.pages['https://shop.test/'] = page(
      'https://www.shop.test/private/b',
      'http://shop.test/private/b',
    );
    expect(await crawl()).toEqual(['https://shop.test/']);
    expect(h.fetched).toHaveLength(1);
  });

  it('crawls when robots.txt cannot be read, as before', async () => {
    site(null, 'error');
    expect(await crawl()).toEqual(ALL);
  });

  async function fetchTimes(robotsTxt: string): Promise<number[]> {
    vi.useFakeTimers();
    site(robotsTxt);
    const done = crawl();
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    return h.fetched.map((f) => f.at - h.fetched[0].at);
  }

  it('waits the crawl delay for GenReadyBot between two pages', async () => {
    expect(
      await fetchTimes('User-agent: *\nCrawl-delay: 1\n\nUser-agent: GenReadyBot\nCrawl-delay: 3'),
    ).toEqual([0, 3000, 6000]);
  });

  it('never waits longer than 10 seconds', async () => {
    expect(await fetchTimes('User-agent: *\nCrawl-delay: 500')).toEqual([0, 10_000, 20_000]);
  });

  it('spends no delay on a page it may not request', async () => {
    h.pages['https://shop.test/'] = page('/private/b', '/a');
    expect(
      await fetchTimes('User-agent: GenReadyBot\nCrawl-delay: 3\nDisallow: /private/'),
    ).toEqual([0, 3000]);
  });
});

describe('crawlerRobots', () => {
  it('uses names that the request header carries', () => {
    expect(ROBOTS_TOKENS).toEqual(['GenReadyBot']);
    for (const token of ROBOTS_TOKENS) expect(GENREADY_BOT_USER_AGENT).toContain(token);
  });

  it('needs every name to be allowed and takes the largest delay', () => {
    const names = ['GenReadyBot', 'OtherName'];
    const rules = crawlerRobots(
      HOST,
      'User-agent: GenReadyBot\nCrawl-delay: 2\nDisallow: /a\n\nUser-agent: OtherName\nCrawl-delay: 5\nDisallow: /b',
      names,
    );
    expect(rules.crawlDelaySeconds).toBe(5);
    expect(rules.isAllowed('https://shop.test/a')).toBe(false);
    expect(rules.isAllowed('https://shop.test/b')).toBe(false);
    expect(rules.isAllowed('https://shop.test/c')).toBe(true);
  });

  it('says nothing about another site', () => {
    const rules = crawlerRobots(HOST, 'User-agent: *\nDisallow: /');
    expect(rules.isAllowed('https://feeds.test/shop')).toBe(true);
  });

  it('keeps only pages it had time to check', async () => {
    const rules = crawlerRobots(HOST, 'User-agent: *\nDisallow: /private/');
    const entries = ALL.map((url) => ({ url }));
    expect((await filterAllowed(entries, rules)).map((e) => e.url)).toEqual(PUBLIC);
    expect(await filterAllowed(entries, rules, -1)).toEqual([]);
  });
});
