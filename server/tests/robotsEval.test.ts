import { describe, it, expect } from 'vitest';
import { isAllowed, parseRobots, splitRobotsLines } from '../services/siteChecks/robotsEval';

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
