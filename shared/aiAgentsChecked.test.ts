import { describe, it, expect } from 'vitest';
import { AI_SEARCH_BOTS, aiAgentsChecked } from './siteChecks';
import { generateCrawlabilityItems } from './fixChecklist';

describe('how many AI agents a blocked list is counted against', () => {
  it('counts a report scored under the current rules against the search and assistant bots', () => {
    expect(aiAgentsChecked({ blockedTrainingAgents: [] })).toBe(AI_SEARCH_BOTS.length);
  });

  it('counts an older report against the 8 bots it was scored on', () => {
    expect(aiAgentsChecked({})).toBe(8);
    expect(aiAgentsChecked(undefined)).toBe(8);
  });
});

describe('the robots.txt fix item', () => {
  const BASE = {
    httpsAnalysis: { status: 'Pass' },
    ttfbMs: 120,
    sitemapAnalysis: { isAccessibleAndValid: true, status: 'Pass' },
    aiDirectives: { noai: false, noimageai: false, noindex: false },
    paywallDetection: { detected: false },
    wafAnalysis: { status: 'Pass', blockedUserAgents: [] },
    gate: { triggered: false, level: null, cap: 100, reason: null },
  };
  const itemFor = (robotsAnalysis: Record<string, unknown>) =>
    generateCrawlabilityItems({ deterministicData: {} }, { ...BASE, robotsAnalysis }).find(
      (item) => item.metric === 'AI Access Rules',
    );

  it('never says more agents are blocked than were checked, on an older report', () => {
    const blocked = [
      'GPTBot',
      'ChatGPT-User',
      'OAI-SearchBot',
      'ClaudeBot',
      'anthropic-ai',
      'PerplexityBot',
      'Google-Extended',
      'CCBot',
    ];
    expect(itemFor({ status: 'Fail', blockedGenerativeAgents: blocked })?.problem).toMatch(
      /^8 of 8 /,
    );
  });

  it('counts against the search and assistant bots on a current report', () => {
    const problem = itemFor({
      status: 'Warn',
      blockedGenerativeAgents: ['PerplexityBot'],
      blockedTrainingAgents: ['GPTBot'],
    })?.problem;
    expect(problem).toMatch(/^1 of 6 /);
  });

  it('asks for nothing when only training crawlers are blocked', () => {
    expect(
      itemFor({ status: 'Pass', blockedGenerativeAgents: [], blockedTrainingAgents: ['GPTBot'] }),
    ).toBeUndefined();
  });
});
