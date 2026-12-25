import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  robots: { content: null as string | null, status: 'success' },
  pages: {} as Record<string, string>,
  redirects: {} as Record<string, string>,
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
    return text === undefined
      ? null
      : { text, contentType: 'text/html', url: h.redirects[url] ?? url };
  }),
}));

/** The real parser. The tests look at the text it gets. */
vi.mock('robots-parser', async (original) => {
  const { default: parse } = await original<{ default: typeof robotsParser }>();
  return { default: vi.fn(parse) };
});

import robotsParser from 'robots-parser';
import { runSpiderCrawl } from '../services/spiderCrawler';
import { GENREADY_BOT_USER_AGENT, ROBOTS_TOKENS } from '../utils/crawlerIdentity';
import { type CrawlerRobots, crawlerRobots, filterAllowed } from '../utils/crawlerRobots';
import { countChecksPerTurn, largeRobotsTxt, longPaths } from './helpers/eventLoopBlock';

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
  h.redirects = {};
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

  it('does not use a page that redirects to a disallowed address', async () => {
    site('User-agent: GenReadyBot\nDisallow: /private/');
    h.redirects['https://shop.test/a'] = 'https://www.shop.test/private/b';
    expect(await crawl()).toEqual(['https://shop.test/']);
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

  it('reads the homepage also when the time for checks is used up', async () => {
    const noTime = crawlerRobots(HOST, 'User-agent: *\nDisallow: /private/', ROBOTS_TOKENS, 0);
    h.redirects['https://shop.test/'] = 'https://www.shop.test/';
    const pages = await runSpiderCrawl({ hostname: HOST, robots: noTime });
    expect(pages.map((p) => p.url)).toEqual(['https://shop.test/']);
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
    const noTime = crawlerRobots(HOST, 'User-agent: *\nDisallow: /private/', ROBOTS_TOKENS, 0);
    expect(await filterAllowed(entries, noTime)).toEqual([]);
  });
});

describe('robots.txt limits', () => {
  const groups: Record<string, string> = {
    'two groups for one name':
      'User-agent: GenReadyBot\nDisallow: /a\n\nUser-agent: X\nDisallow: /\n\nUser-agent: GenReadyBot\nDisallow: /b',
    'a shared group': 'User-agent: X\nUser-agent: GenReadyBot\nUser-agent: *\nDisallow: /a',
    'a group for * and our own':
      'User-agent: *\nDisallow: /\n\nUser-agent: GenReadyBot\nDisallow: /b',
    'only a group for *': 'User-agent: *\nDisallow: /a\nAllow: /a/ok',
    'only a group for another name': 'User-agent: X\nDisallow: /',
    'our name with no rule': 'User-agent: *\nDisallow: /\n\nUser-agent: GenReadyBot',
    'our name with an empty Disallow':
      'User-agent: *\nDisallow: /\nUser-agent: GenReadyBot\nDisallow:',
    'our name with only a delay':
      'User-agent: *\nDisallow: /\n\nUser-agent: GenReadyBot\nCrawl-delay: 2',
    'equal length': 'User-agent: *\nDisallow: /a\nAllow: /a\nAllow: /b\nDisallow: /b',
    comments: '# top\nUser-agent: GenReadyBot # us\nDisallow: /a # not this\n#Disallow: /b',
    'a byte order mark': '\uFEFFUser-agent: GenReadyBot\nDisallow: /a',
    'CR LF and CR': 'User-agent: GenReadyBot\r\nDisallow: /a\rDisallow: /b\r\n',
    'no space and other case': 'USER-AGENT:genreadybot/2.0\nDISALLOW:/a\ndisallow : /b',
    'a sitemap line between names':
      'User-agent: GenReadyBot\nSitemap: https://shop.test/s.xml\nUser-agent: X\nDisallow: /a',
    'an unknown field between names':
      'User-agent: GenReadyBot\nFoo: 1\nUser-agent: *\nDisallow: /a',
    'lines with no field': 'User-agent: GenReadyBot\nfoo\n: x\n\nUser-agent: *\nDisallow: /a',
    'rules before a name': 'Disallow: /\nUser-agent: GenReadyBot\nDisallow: /b',
    'an empty name':
      'User-agent:\nUser-agent: GenReadyBot\nDisallow: /a\nUser-agent:\nDisallow: /b',
    'wildcards and an end mark': 'User-agent: *\nDisallow: /*?sort=\nDisallow: /*.pdf$\nAllow: /a$',
    'a colon and a space in a path': 'User-agent: *\nDisallow: /a:b\nDisallow: /my page',
    'escapes and other alphabets':
      'User-agent: *\nDisallow: /caf\u00e9\nDisallow: /%e2%82%ac\nDisallow: /100%',
    'delays, the last number counts':
      'User-agent: *\nCrawl-delay: 9\nCrawl-delay: 4\nCrawl-delay: soon\nUser-agent: X\nCrawl-delay: 7',
    'an empty delay': 'User-agent: *\nCrawl-delay: 9\nCrawl-delay:',
  };
  const paths = [
    ...['/', '/a', '/a/ok', '/b', '/b/c', '/a:b', '/my%20page', '/my page', '/c?sort=1'],
    ...['/x.pdf', '/x.pdf?y', '/caf\u00e9', '/%E2%82%AC', '/%e2%82%ac', '/100%'],
  ];

  it.each(Object.entries(groups))('answers as robots-parser does: %s', (_, file) => {
    for (const name of ['GenReadyBot', 'Other']) {
      const plain = robotsParser(`https://${HOST}/robots.txt`, file);
      const ours = crawlerRobots(HOST, file, [name]);
      expect(ours.crawlDelaySeconds).toBe(plain.getCrawlDelay(name) ?? 0);
      for (const path of paths) {
        const url = `https://${HOST}${path}`;
        expect([path, ours.isAllowed(url)]).toEqual([path, plain.isAllowed(url, name) !== false]);
      }
    }
  });

  const repeat = (n: number, line: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => line(i)).join('\n');
  /** These rules, with a note of each check. */
  const slow = (rules: CrawlerRobots, spend: (url: string) => void): CrawlerRobots => ({
    ...rules,
    check(url) {
      spend(url);
      return rules.check(url);
    },
  });

  it('gives the parser only the groups of our names, so names times rules stays small', () => {
    const n = 5_000;
    const file = `${repeat(n, (i) => `User-agent: b${i}`)}\nUser-agent: *\n${repeat(n, (i) => `Disallow: /p${i}/`)}`;
    const rules = crawlerRobots(HOST, file);
    const parsed = vi.mocked(robotsParser).mock.lastCall![1];
    expect(parsed.match(/^User-agent:.*$/gm)).toEqual(['User-agent: *']);
    expect(rules.isAllowed(`https://${HOST}/p${n - 1}/x`)).toBe(false);
    expect(rules.isAllowed(`https://${HOST}/q`)).toBe(true);
  });

  it('does not start a check that needs too many steps', () => {
    const rules = crawlerRobots(HOST, `User-agent: *\n${repeat(12_000, () => 'Disallow: /*a*b')}`);
    const match = vi.spyOn(vi.mocked(robotsParser).mock.results.at(-1)!.value, 'isAllowed');
    expect(rules.check(`https://${HOST}/${'a'.repeat(2_000)}`)).toBe('unchecked');
    expect(match).not.toHaveBeenCalled();
    expect(rules.check(`https://${HOST}/a`)).toBe('allowed');
    expect(match).toHaveBeenCalledOnce();
  });

  it('leaves out a URL over 2,048 characters', () => {
    const rules = crawlerRobots(HOST, '');
    const base = `https://${HOST}/`;
    expect(rules.isAllowed(base + 'a'.repeat(2_048 - base.length))).toBe(true);
    expect(rules.isAllowed(base + 'a'.repeat(2_049 - base.length))).toBe(false);
  });

  it('counts the first 20,000 rules of a name', () => {
    const file = `User-agent: *\n${repeat(20_000, (i) => `Disallow: /p${i}/`)}\nDisallow: /late`;
    const rules = crawlerRobots(HOST, file);
    expect(rules.isAllowed(`https://${HOST}/p19999/`)).toBe(false);
    expect(rules.isAllowed(`https://${HOST}/late`)).toBe(true);
  });

  it('leaves out a rule with more than 20 wildcards', () => {
    const rule = (n: number) => `User-agent: *\nDisallow: /${'*a'.repeat(n)}`;
    const url = `https://${HOST}/${'a'.repeat(30)}`;
    expect(crawlerRobots(HOST, rule(20)).isAllowed(url)).toBe(false);
    expect(crawlerRobots(HOST, rule(21)).isAllowed(url)).toBe(true);
  });

  it('stops at the limit of a list', async () => {
    const rules = crawlerRobots(HOST, 'User-agent: *\nDisallow: /private/');
    const entries = ['/private/a', '/b', '/c', '/d'].map((p) => ({ url: `https://${HOST}${p}` }));
    const allowed = await filterAllowed(entries, rules, { limit: 2 });
    expect(allowed.map((e) => new URL(e.url).pathname)).toEqual(['/b', '/c']);
  });

  it('shares one time budget over all lists and names the site once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Checks of 60 ms each: the third one uses up the 150 ms.
    const rules = crawlerRobots(HOST, '', ROBOTS_TOKENS, 150);
    const list = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `${ALL[0]}p${i}` }));
    await countChecksPerTurn(async (spend) => {
      const robots = slow(rules, spend);
      expect(await filterAllowed(list(2), robots)).toHaveLength(2);
      expect(await filterAllowed(list(12), robots)).toHaveLength(1);
      expect(await filterAllowed(list(1), robots)).toEqual([]);
    });
    expect(rules.usage.unchecked).toBe(12);
    expect(warn.mock.calls.map((c) => c[0])).toEqual([expect.stringContaining(HOST)]);
    warn.mockRestore();
  });

  it('logs once when pages go over the step limit', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rules = crawlerRobots(HOST, largeRobotsTxt(3_000));
    for (const path of longPaths(3)) expect(rules.isAllowed(`https://${HOST}${path}`)).toBe(false);
    expect(warn.mock.calls.map((c) => c[0])).toEqual([expect.stringContaining(HOST)]);
    warn.mockRestore();
  });

  it('gives other work a turn between two slow checks of a crawl', async () => {
    h.pages['https://shop.test/'] = page(...Array.from({ length: 20 }, (_, i) => `/p${i}`));
    const { checks, mostPerTurn } = await countChecksPerTurn((spend) =>
      runSpiderCrawl({ hostname: HOST, robots: slow(crawlerRobots(HOST, ''), spend) }),
    );
    expect(checks).toBeGreaterThan(20);
    expect(mostPerTurn).toBe(1);
  });

  it('gives other work the same turns while 5 sites are checked together', async () => {
    const { checks, mostPerTurn } = await countChecksPerTurn(async (spend) => {
      const found = await Promise.all(
        Array.from({ length: 5 }, (_, i) => {
          const entries = longPaths(12).map((p) => ({ url: `https://shop${i}.test${p}` }));
          return filterAllowed(entries, slow(crawlerRobots(`shop${i}.test`, ''), spend));
        }),
      );
      expect(found.map((f) => f.length)).toEqual(Array(5).fill(12));
    });
    expect(checks).toBe(60);
    expect(mostPerTurn).toBe(1);
  });
});
