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
  });
});
