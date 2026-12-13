import { describe, it, expect } from 'vitest';
import { urgencyTriggers } from './urgencyTriggers';
import { AI_SEARCH_BOTS } from './siteChecks';
import type { ChecklistItem } from './fixChecklist';

const item = (metric: string, severity: ChecklistItem['severity'] = 'high'): ChecklistItem => ({
  severity,
  category: 'crawlability',
  metric,
  problem: 'p',
  fix: 'f',
});

const none = { crawlability: null, jsMissingPercent: null, checklist: [] as ChecklistItem[] };

describe('urgencyTriggers', () => {
  it('returns nothing when the report has no data', () => {
    expect(urgencyTriggers(none)).toEqual([]);
    expect(urgencyTriggers({ ...none, jsMissingPercent: undefined })).toEqual([]);
  });

  it('names the search bots that robots.txt blocks', () => {
    const blocked = ['OAI-SearchBot', 'PerplexityBot', 'Claude-User'];
    const result = urgencyTriggers({
      ...none,
      crawlability: { robotsAnalysis: { blockedGenerativeAgents: blocked } },
    });
    expect(result).toEqual([{ key: 'robots', blocked, total: AI_SEARCH_BOTS.length }]);
  });

  it('ignores a robots.txt that blocks only training bots', () => {
    const result = urgencyTriggers({
      ...none,
      crawlability: { robotsAnalysis: { blockedGenerativeAgents: [] } },
    });
    expect(result).toEqual([]);
  });

  it('keeps only search bots from an old report that mixed in training bots', () => {
    const result = urgencyTriggers({
      ...none,
      crawlability: {
        robotsAnalysis: { blockedGenerativeAgents: ['GPTBot', 'CCBot', 'PerplexityBot'] },
      },
    });
    expect(result).toEqual([
      { key: 'robots', blocked: ['PerplexityBot'], total: AI_SEARCH_BOTS.length },
    ]);
  });

  it('ignores an old report whose list holds only training bots', () => {
    const result = urgencyTriggers({
      ...none,
      crawlability: { robotsAnalysis: { blockedGenerativeAgents: ['GPTBot', 'CCBot'] } },
    });
    expect(result).toEqual([]);
  });

  it('flags a firewall refusal', () => {
    const result = urgencyTriggers({ ...none, crawlability: { botRefusal: { status: 403 } } });
    expect(result).toEqual([{ key: 'firewall' }]);
  });

  it('flags a JavaScript gap from 30 percent', () => {
    expect(urgencyTriggers({ ...none, jsMissingPercent: 29 })).toEqual([]);
    expect(urgencyTriggers({ ...none, jsMissingPercent: 30 })).toEqual([
      { key: 'jsGap', missingPercent: 30 },
    ]);
  });

  it('rounds the gap before it compares', () => {
    expect(urgencyTriggers({ ...none, jsMissingPercent: 29.6 })).toEqual([
      { key: 'jsGap', missingPercent: 30 },
    ]);
  });

  it('counts critical and high items that no other trigger covers', () => {
    const result = urgencyTriggers({
      ...none,
      checklist: [
        item('Links to Sources'),
        item('Structured Data', 'critical'),
        item('AI Access Rules'),
        item('Firewall', 'critical'),
        item('JavaScript Rendering Gap'),
        item('Headings', 'medium'),
      ],
    });
    expect(result).toEqual([{ key: 'issues', count: 2 }]);
  });

  it('orders robots, firewall, jsGap, issues', () => {
    const result = urgencyTriggers({
      crawlability: {
        robotsAnalysis: { blockedGenerativeAgents: ['PerplexityBot'] },
        botRefusal: { status: 403 },
      },
      jsMissingPercent: 60,
      checklist: [item('Links to Sources')],
    });
    expect(result.map((t) => t.key)).toEqual(['robots', 'firewall', 'jsGap', 'issues']);
  });
});
