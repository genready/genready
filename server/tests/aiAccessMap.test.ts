import { describe, it, expect } from 'vitest';
import { parseRobots, isAllowed } from '../services/siteChecks/robotsEval';
import { computeAiAccessMap } from '../services/siteChecks/aiAccessMap';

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

describe('computeAiAccessMap', () => {
  const pages = [
    { url: 'https://x.com/docs/a' },
    { url: 'https://x.com/docs/b' },
    { url: 'https://x.com/blog/a' },
  ];
  it('reports blocked sections per bot with page counts', () => {
    const result = computeAiAccessMap({ robotsTxt: ROBOTS, pages });
    expect(result.status).toBe('fail');
    expect(result.robotsFound).toBe(true);
    const gpt = result.bots.find((b) => b.bot === 'GPTBot')!;
    expect(gpt.blockedSections).toEqual([{ section: '/docs', affectedPages: 2 }]);
    expect(gpt.fullyBlocked).toBe(false);
    const pplx = result.bots.find((b) => b.bot === 'PerplexityBot')!;
    expect(pplx.fullyBlocked).toBe(true);
    expect(result.totalBlockedPages).toBe(3); // every page blocked for at least one bot
  });
  it('passes with no robots.txt (default allow)', () => {
    const result = computeAiAccessMap({ robotsTxt: null, pages });
    expect(result.status).toBe('pass');
    expect(result.robotsFound).toBe(false);
    expect(result.totalBlockedPages).toBe(0);
    expect(result.firewallBlockedPages).toBe(0);
  });

  // A firewall stops the crawler before robots.txt is consulted, and it caps
  // the page's crawlability score at 10. Reporting a clean pass here while the
  // score says 10 is the contradiction this counting exists to prevent.
  it('fails when a firewall blocks bots even though robots.txt permits everything', () => {
    const permissive = 'User-agent: *\nAllow: /';
    const result = computeAiAccessMap({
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

  it('fails on a firewall block even with no robots.txt at all', () => {
    const result = computeAiAccessMap({
      robotsTxt: null,
      pages: [{ url: 'https://x.com/', wafBlocked: true }],
    });
    expect(result.status).toBe('fail');
    expect(result.robotsFound).toBe(false);
    expect(result.firewallBlockedPages).toBe(1);
  });

  it('treats a page with no waf signal as not firewall-blocked', () => {
    const result = computeAiAccessMap({ robotsTxt: null, pages });
    expect(result.status).toBe('pass');
    expect(result.firewallBlockedPages).toBe(0);
  });
});

describe('query strings', () => {
  it('applies a rule on the query string, as crawlers do', () => {
    const result = computeAiAccessMap({
      robotsTxt: 'User-agent: *\nDisallow: /*?',
      pages: [{ url: 'https://x.com/search?q=1' }, { url: 'https://x.com/about' }],
    });
    expect(result.totalBlockedPages).toBe(1);
  });
});
