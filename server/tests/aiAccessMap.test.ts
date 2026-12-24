import { describe, it, expect, vi } from 'vitest';
import { parseRobots, isAllowed } from '../services/siteChecks/robotsEval';
import { computeAiAccessMap, type AiAccessMapInput } from '../services/siteChecks/aiAccessMap';
import { isCheckError, type AiAccessMapResult } from '@shared/siteChecks';
import { evaluateBlockedAiBots } from '../services/crawlabilityAnalysis';
import { computeSiteChecks } from '../services/siteChecks';
import { largeRobotsTxt, longestBlock, longPaths } from './helpers/eventLoopBlock';

const ROBOTS = `
User-agent: *
Disallow: /admin

User-agent: GPTBot
Disallow: /docs
Allow: /docs/public

User-agent: PerplexityBot
Disallow: /
`;

describe('robotsEval', () => {
  const rules = parseRobots(ROBOTS);
  it('uses the specific group over wildcard, longest match wins, Allow beats Disallow on ties', () => {
    expect(isAllowed(rules, 'GPTBot', '/docs/setup')).toBe(false);
    expect(isAllowed(rules, 'GPTBot', '/docs/public/a')).toBe(true);
    // GPTBot has its own group, so the wildcard /admin rule does not apply
    expect(isAllowed(rules, 'GPTBot', '/admin')).toBe(true);
    expect(isAllowed(rules, 'ClaudeBot', '/admin')).toBe(false); // falls back to *
    expect(isAllowed(rules, 'ClaudeBot', '/blog')).toBe(true);
    expect(isAllowed(rules, 'PerplexityBot', '/anything')).toBe(false);
  });
  it('is case-insensitive on user-agent names', () => {
    expect(isAllowed(rules, 'gptbot', '/docs/x')).toBe(false);
  });

  it('supports * wildcard matching any sequence', () => {
    const wildcardRules = parseRobots(`
User-agent: BadBot
Disallow: /*
`);
    expect(isAllowed(wildcardRules, 'BadBot', '/anything')).toBe(false);
  });

  it('supports trailing $ anchor for extension blocking', () => {
    const pdfRules = parseRobots(`
User-agent: BadBot
Disallow: /*.pdf$
`);
    expect(isAllowed(pdfRules, 'BadBot', '/reports/q3.pdf')).toBe(false);
    expect(isAllowed(pdfRules, 'BadBot', '/reports/q3.html')).toBe(true);
  });

  it('supports * wildcard within a path segment', () => {
    const adminRules = parseRobots(`
User-agent: BadBot
Disallow: /admin/*
`);
    expect(isAllowed(adminRules, 'BadBot', '/admin/users')).toBe(false);
    expect(isAllowed(adminRules, 'BadBot', '/about')).toBe(true);
  });
});

async function accessMap(input: AiAccessMapInput): Promise<AiAccessMapResult> {
  const result = await computeAiAccessMap(input);
  if (isCheckError(result)) throw new Error('no answer');
  return result;
}

describe('computeAiAccessMap', () => {
  const pages = [
    { url: 'https://x.com/docs/a' },
    { url: 'https://x.com/docs/b' },
    { url: 'https://x.com/blog/a' },
  ];
  it('reports blocked sections per bot with page counts', async () => {
    const result = await accessMap({ robotsTxt: ROBOTS, pages });
    expect(result.status).toBe('fail');
    expect(result.robotsFound).toBe(true);
    const gpt = result.bots.find((b) => b.bot === 'GPTBot')!;
    expect(gpt.blockedSections).toEqual([{ section: '/docs', affectedPages: 2 }]);
    expect(gpt.fullyBlocked).toBe(false);
    const pplx = result.bots.find((b) => b.bot === 'PerplexityBot')!;
    expect(pplx.fullyBlocked).toBe(true);
    expect(result.totalBlockedPages).toBe(3); // every page blocked for at least one bot
  });
  it('passes with no robots.txt (default allow)', async () => {
    const result = await accessMap({ robotsTxt: null, pages });
    expect(result.status).toBe('pass');
    expect(result.robotsFound).toBe(false);
    expect(result.totalBlockedPages).toBe(0);
    expect(result.firewallBlockedPages).toBe(0);
  });

  // A firewall stops the crawler before robots.txt is consulted, and it caps
  // the page's crawlability score at 10. Reporting a clean pass here while the
  // score says 10 is the contradiction this counting exists to prevent.
  it('fails when a firewall blocks bots even though robots.txt permits everything', async () => {
    const permissive = 'User-agent: *\nAllow: /';
    const result = await accessMap({
      robotsTxt: permissive,
      pages: [
        { url: 'https://x.com/', wafBlocked: true },
        { url: 'https://x.com/docs/a', wafBlocked: true },
        { url: 'https://x.com/blog/a' },
      ],
    });
    expect(result.status).toBe('fail');
    expect(result.totalBlockedPages).toBe(0); // robots.txt blocks nothing
    expect(result.firewallBlockedPages).toBe(2);
  });

  it('fails on a firewall block even with no robots.txt at all', async () => {
    const result = await accessMap({
      robotsTxt: null,
      pages: [{ url: 'https://x.com/', wafBlocked: true }],
    });
    expect(result.status).toBe('fail');
    expect(result.robotsFound).toBe(false);
    expect(result.firewallBlockedPages).toBe(1);
  });

  it('treats a page with no waf signal as not firewall-blocked', async () => {
    const result = await accessMap({ robotsTxt: null, pages });
    expect(result.status).toBe('pass');
    expect(result.firewallBlockedPages).toBe(0);
  });
});

describe('query strings', () => {
  it('applies a rule on the query string, as crawlers do', async () => {
    const result = await accessMap({
      robotsTxt: 'User-agent: *\nDisallow: /*?',
      pages: [{ url: 'https://x.com/search?q=1' }, { url: 'https://x.com/about' }],
    });
    expect(result.totalBlockedPages).toBe(1);
  });
});

describe('a robots.txt with many rules', () => {
  const pages = longPaths(5).map((p) => ({ url: `https://x.com${p}` }));
  // Far above the measured time (under 100 ms), for a slow CI runner.
  const LONGEST_BLOCK_MS = 1_000;

  it('gives other work regular turns and still answers', async () => {
    const robotsTxt = `${largeRobotsTxt()}\nDisallow: /a\n\nUser-agent: GPTBot\nAllow: /`;
    let result: Awaited<ReturnType<typeof accessMap>> | undefined;
    const block = await longestBlock(async () => {
      result = await accessMap({ robotsTxt, pages });
    });
    expect(block).toBeLessThan(LONGEST_BLOCK_MS);
    expect(result?.totalBlockedPages).toBe(5);
    expect(result?.bots.map((b) => b.bot)).not.toContain('GPTBot');
  }, 30_000);

  it('reports the check as not completed when it reaches its limit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const checks = await computeSiteChecks({
      hostname: 'x.com',
      robotsTxt: largeRobotsTxt(32_000),
      discovered: [],
      pages: pages.map((p) => ({ ...p, pageType: 'other', schemaTypesFound: [] })),
      fetchText: async () => null,
    });
    warn.mockRestore();
    expect(checks.aiAccess).toEqual({ status: 'error' });
  }, 30_000);

  it('keeps the pages that a firewall blocks when it reaches its limit', async () => {
    const result = await computeAiAccessMap({
      robotsTxt: largeRobotsTxt(32_000),
      pages: pages.map((p, i) => ({ ...p, wafBlocked: i < 2 })),
    });
    expect(result).toEqual({ status: 'error', firewallBlockedPages: 2 });
  }, 30_000);

  it.each([
    ['5,000 plain rules', (i: number) => `/shop/category-${i}/private/`, 5_000],
    ['250 filter rules', (i: number) => `/*?*filter${i}=`, 250],
  ])(
    'answers for a site of 5,000 pages with %s',
    async (_name, rule, count) => {
      const rules = Array.from({ length: count }, (_, i) => `Disallow: ${rule(i)}`).join('\n');
      const site = Array.from({ length: 5_000 }, (_, i) => ({
        url: `https://x.com/shop/category-${i % 50}/red-linen-dress-with-long-sleeves-${i}?color=red`,
      }));
      const result = await computeAiAccessMap({
        robotsTxt: `User-agent: *\n${rules}\nDisallow: /shop/category-7/`,
        pages: site,
      });
      expect(result).toMatchObject({ status: 'fail', robotsFound: true, totalBlockedPages: 100 });
    },
    60_000,
  );

  it('reads one file per turn when 5 reports start together', async () => {
    // A clock that only the reads move, 60 ms each, and a count of the turns.
    let clock = 0;
    let turn = 0;
    const readsPerTurn = new Map<number, number>();
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const slowFile = {
      split(separator: RegExp) {
        clock += 60;
        readsPerTurn.set(turn, (readsPerTurn.get(turn) ?? 0) + 1);
        return 'User-agent: *\nDisallow: /private/'.split(separator);
      },
    } as unknown as string;
    let done = false;
    const count = () => {
      turn += 1;
      if (!done) setImmediate(count);
    };
    count();
    await Promise.all(
      pages.map((page, i) =>
        i % 2
          ? evaluateBlockedAiBots(slowFile, '/a')
          : computeAiAccessMap({ robotsTxt: slowFile, pages: [page] }),
      ),
    );
    done = true;
    now.mockRestore();
    expect([...readsPerTurn.values()]).toEqual([1, 1, 1, 1, 1]);
  });
});
