import { describe, it, expect } from 'vitest';
import {
  RobotsLimitError,
  blockedBots,
  checkBudget,
  isAllowed,
  parseRobots,
  splitRobotsLines,
} from '../services/siteChecks/robotsEval';
import { largeRobotsTxt, longPaths } from './helpers/eventLoopBlock';

/**
 * Group boundaries per RFC 9309 §2.2.4 and Google's parser: a run of
 * user-agent lines ends only at an allow or disallow rule. Other records
 * (Sitemap, Crawl-delay, unknown fields) and blank lines do not end it.
 */
describe('robots.txt groups', () => {
  it('keeps a Sitemap line between user-agent lines inside one group', () => {
    const rules = parseRobots(
      'User-agent: Googlebot\nSitemap: https://example.com/sitemap.xml\nUser-agent: GPTBot\nDisallow: /',
    );
    expect(isAllowed(rules, 'Googlebot', '/')).toBe(false);
    expect(isAllowed(rules, 'GPTBot', '/')).toBe(false);
  });

  it('keeps a Crawl-delay line and a blank line inside one group', () => {
    const rules = parseRobots(
      'User-agent: bingbot\nCrawl-delay: 10\n\nUser-agent: GPTBot\nDisallow: /blog/',
    );
    expect(isAllowed(rules, 'bingbot', '/blog/post')).toBe(false);
    expect(isAllowed(rules, 'GPTBot', '/blog/post')).toBe(false);
  });

  it('starts a new group after a rule', () => {
    const rules = parseRobots(
      'User-agent: Googlebot\nDisallow: /a\nUser-agent: GPTBot\nDisallow: /b',
    );
    expect(isAllowed(rules, 'Googlebot', '/b')).toBe(true);
    expect(isAllowed(rules, 'GPTBot', '/a')).toBe(true);
  });

  it('reads the user-agent spellings Google accepts', () => {
    const rules = parseRobots(
      'Useragent: Googlebot\nUser-agent Bingbot\nUser-agent: GPTBot\nDisallow: /',
    );
    expect(isAllowed(rules, 'Googlebot', '/')).toBe(false);
    expect(isAllowed(rules, 'Bingbot', '/')).toBe(false);
  });

  it('reads CRLF files', () => {
    const rules = parseRobots('User-agent: GPTBot\r\nDisallow: /x\r\n');
    expect(isAllowed(rules, 'GPTBot', '/x/y')).toBe(false);
  });
});

describe('wildcard matching cost', () => {
  it('matches a pattern with many wildcards in linear time', () => {
    // A backtracking regex takes minutes on this (review finding C1).
    const rules = parseRobots(
      `User-agent: *\nDisallow: /*a*a*a*a*a*a*b\nDisallow: /${'a'.repeat(80)}\n`,
    );
    const start = Date.now();
    expect(isAllowed(rules, 'GPTBot', `/${'a'.repeat(80)}`)).toBe(false);
    expect(isAllowed(rules, 'GPTBot', `/${'a'.repeat(5000)}`)).toBe(false);
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('keeps the wildcard and end-anchor meaning', () => {
    const rules = parseRobots('User-agent: *\nDisallow: /*.pdf$\nDisallow: /a*c\nAllow: /a*c/ok\n');
    expect(isAllowed(rules, 'X', '/files/x.pdf')).toBe(false);
    expect(isAllowed(rules, 'X', '/files/x.pdf?dl=1')).toBe(true);
    expect(isAllowed(rules, 'X', '/abbbc/zz')).toBe(false);
    expect(isAllowed(rules, 'X', '/abc/ok/1')).toBe(true);
    expect(isAllowed(rules, 'X', '/ab')).toBe(true);
    expect(isAllowed(rules, 'X', '/x$y')).toBe(true);
  });
});

describe('line endings', () => {
  it('ends a line at a lone CR, as Google and robots-parser do', () => {
    const rules = parseRobots('User-agent: *\rDisallow: /secret\r');
    expect(isAllowed(rules, 'Googlebot', '/secret')).toBe(false);
    expect(splitRobotsLines('a\rb\r\nc\nd')).toEqual(['a', 'b', 'c', 'd']);
  });
});

/**
 * The matcher keeps a list of positions instead of a boolean array per
 * character (fix round 4 of the robots guard). This is the old matcher; the
 * new one must agree with it on every input, astral and lone surrogates too.
 */
function oldRuleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const pattern = anchored ? rulePath.slice(0, -1) : rulePath;
  let reachable: boolean[] = new Array(path.length + 1).fill(false);
  reachable[0] = true;
  for (const ch of pattern) {
    const next: boolean[] = new Array(path.length + 1).fill(false);
    let any = false;
    if (ch === '*') {
      const first = reachable.indexOf(true);
      for (let p = first; p <= path.length; p++) next[p] = true;
      any = first !== -1;
    } else {
      for (let p = 0; p < path.length; p++) {
        if (reachable[p] && path[p] === ch) {
          next[p + 1] = true;
          any = true;
        }
      }
    }
    if (!any) return false;
    reachable = next;
  }
  return anchored ? reachable[path.length] : true;
}

describe('rule matching', () => {
  it('agrees with the old matcher on 20,000 seeded random rules and paths', () => {
    let seed = 0x9e3779b9;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const alphabet = ['/', 'a', 'b', '*', '$', '中', '😀', '\uD83D', '\uDE00', '%', '?'];
    const word = (max: number, chars: string[]) =>
      Array.from(
        { length: Math.floor(rand() * max) },
        () => chars[Math.floor(rand() * chars.length)],
      ).join('');
    let checked = 0;
    for (let i = 0; i < 20000; i++) {
      const pattern = `/${word(8, alphabet)}`;
      const path = `/${word(
        10,
        alphabet.filter((c) => c !== '*' && c !== '$'),
      )}`;
      const rules = parseRobots(`User-agent: *\nDisallow: ${pattern}\n`);
      expect([pattern, path, isAllowed(rules, 'x', path)]).toEqual([
        pattern,
        path,
        !oldRuleMatches(pattern, path),
      ]);
      checked++;
    }
    expect(checked).toBe(20000);
  });

  it('never matches a character outside the BMP, as before', () => {
    const rules = parseRobots('User-agent: *\nDisallow: /😀\n');
    expect(isAllowed(rules, 'x', '/😀')).toBe(true);
    expect(oldRuleMatches('/😀', '/😀')).toBe(false);
  });
});

describe('hostile robots.txt (security audit run-3)', () => {
  // n user-agent lines then m rules stored a copy of every rule for every
  // agent line: n*m objects from a file under the 500 KiB cap.
  const agents = (n: number, prefix: string) =>
    Array.from({ length: n }, (_, i) => `User-agent: ${prefix}${i}`).join('\n');
  const rules = (m: number) => Array.from({ length: m }, (_, i) => `Disallow: /p${i}`).join('\n');

  it('parses a many-agents, many-rules file fast and with bounded storage', () => {
    const text = `${agents(15_000, 'a')}\n${rules(15_000)}`;
    const start = performance.now();
    const parsed = parseRobots(text);
    expect(performance.now() - start).toBeLessThan(1000);
    let stored = 0;
    for (const group of parsed.groups.values()) stored += group.length;
    expect(stored).toBeLessThanOrEqual(250_000);
  });

  it('stores one entry per rule when the same agent line repeats', () => {
    const parsed = parseRobots(`${'User-agent: gptbot\n'.repeat(5_000)}${rules(3)}`);
    expect(parsed.groups.get('gptbot')).toHaveLength(3);
  });
});

describe('limits of a check', () => {
  const FILE = [
    'User-agent: *\nDisallow: /private/\nAllow: /private/ok$\nDisallow: /*?sort=',
    'User-agent: A\nUser-agent: B\nDisallow: /b\nAllow: /b/c',
    'User-agent: B\nDisallow: /',
    'User-agent: C',
  ].join('\n\n');
  const bots = ['A', 'B', 'C', 'Other', 'Another'];
  const paths = ['/', '/private/', '/private/ok', '/private/ok/x', '/b', '/b/c', '/x?sort=1'];

  it('gives the same answers for a list as for each page', async () => {
    const rules = parseRobots(FILE);
    expect(await blockedBots(rules, bots, paths)).toEqual(
      paths.map((path) => bots.filter((bot) => !isAllowed(rules, bot, path))),
    );
  });

  it('gives no answer for a page over the budget', () => {
    const rules = parseRobots(largeRobotsTxt());
    const [path] = longPaths(1);
    expect(isAllowed(rules, 'A', path)).toBe(true);
    expect(() => isAllowed(rules, 'A', path, checkBudget(1_000))).toThrow(RobotsLimitError);
  });

  it('shares one budget over several checks', () => {
    const rules = parseRobots('User-agent: *\nDisallow: /*b');
    const budget = checkBudget(250);
    const path = `/${'a'.repeat(100)}`;
    expect(isAllowed(rules, 'A', path, budget)).toBe(true);
    expect(() => isAllowed(rules, 'A', path, budget)).toThrow(RobotsLimitError);
  });

  it('gives no answer for a list over the budget', async () => {
    const rules = parseRobots(largeRobotsTxt());
    await expect(blockedBots(rules, bots, longPaths(5), 1_000_000)).rejects.toThrow(
      RobotsLimitError,
    );
  });

  it('reads several wildcards in a row as one', () => {
    const rules = parseRobots('User-agent: *\nDisallow: /a****b\nDisallow: /***$\nAllow: /c**$');
    const budget = checkBudget(200);
    expect(isAllowed(rules, 'A', '/a1b', budget)).toBe(false);
    expect(isAllowed(rules, 'A', '/c1', budget)).toBe(true);
    const long = parseRobots(`User-agent: *\nDisallow: /${'*'.repeat(100_000)}b`);
    expect(isAllowed(long, 'A', '/aab', checkBudget(1_000))).toBe(false);
  });
});
