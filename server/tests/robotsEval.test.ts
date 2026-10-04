import { describe, it, expect } from 'vitest';
import { isAllowed, parseRobots } from '../services/siteChecks/robotsEval';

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
