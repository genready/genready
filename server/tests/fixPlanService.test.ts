import { describe, it, expect, vi } from 'vitest';

// Mock db before importing fixPlanService (db.ts throws without DATABASE_URL)
vi.mock('../db', () => ({
  db: { select: vi.fn(), execute: vi.fn(), update: vi.fn(), insert: vi.fn() },
}));

import { buildFixPlan } from '../services/fixPlanService';
import type { AggregatedIssue } from '../services/domainIssuesAggregator';
import type { SiteChecks } from '@shared/siteChecks';

const issue = (over: Partial<AggregatedIssue>): AggregatedIssue => ({
  metric: 'Filler Words',
  category: 'content',
  maxSeverity: 'medium',
  affectedPageCount: 2,
  scannedPageCount: 2,
  confidence: 'exact',
  bySection: [],
  examplePages: [
    { reportId: 'r1', url: 'https://x.com/blog/a', severity: 'medium', problem: 'p' },
    { reportId: 'r2', url: 'https://x.com/blog/b', severity: 'medium', problem: 'p' },
  ],
  commonFix: 'Cut filler',
  commonProblem: 'Too much filler',
  ...over,
});

const checks: SiteChecks = {
  version: 1,
  computedAt: '2026-07-19T00:00:00Z',
  llmsTxt: {
    status: 'fail',
    present: false,
    fullVariantPresent: false,
    listedCount: 0,
    matchedCount: 0,
    topPagesMissing: [],
    staleEntries: [],
  },
  aiAccess: {
    status: 'fail',
    robotsFound: true,
    bots: [
      {
        bot: 'GPTBot',
        fullyBlocked: false,
        blockedSections: [{ section: '/docs', affectedPages: 18 }],
      },
    ],
    totalBlockedPages: 18,
  },
  schemaConsistency: {
    status: 'warn',
    gaps: [
      {
        pageType: 'blog_post',
        expectedType: 'Article',
        withCount: 28,
        missingCount: 12,
        missingUrls: ['https://x.com/blog/a'],
      },
    ],
  },
  agentStandards: {
    status: 'warn',
    detectedCount: 0,
    totalCount: 8,
    standards: [
      { key: 'mcpServerCard', label: 'MCP server card', detected: false, fix: 'Publish mcp.json' },
    ],
  },
};

describe('buildFixPlan', () => {
  const pageTypeByUrl = new Map([
    ['https://x.com/blog/a', 'blog_post'],
    ['https://x.com/blog/b', 'blog_post'],
  ]);

  it('ranks critical site checks above medium issues and low agent standards last', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks, pageTypeByUrl });
    const severities = plan.actions.map((a) => a.severity);
    expect(severities).toEqual(['critical', 'high', 'medium', 'medium', 'low']);
    expect(plan.actions[0].title).toContain('Unblock AI crawlers');
    expect(plan.actions[1].title).toContain('llms.txt');
    expect(plan.actions[plan.actions.length - 1].source).toBe('site_check');
  });

  it('assigns impact tiers from severity and weighted impact', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks, pageTypeByUrl });
    expect(plan.actions[0].impactTier).toBe('high'); // critical is always high tier
    const fillerAction = plan.actions.find((a) => a.title.includes('Filler'))!;
    // 2 blog_post pages x weight 1.5 = 3.0 weighted impact -> below 12 -> low tier
    expect(fillerAction.impactTier).toBe('low');
  });

  it('builds a plan from issues alone for legacy runs (checks null)', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks: null, pageTypeByUrl });
    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0].source).toBe('issue');
    expect(plan.actions[0].verifyUrls).toEqual(['https://x.com/blog/a', 'https://x.com/blog/b']);
  });

  it('assigns low impact tier to stale-only llms.txt coverage warning (no top pages missing)', () => {
    const checksWithStaleOnly: SiteChecks = {
      ...checks,
      llmsTxt: {
        status: 'warn',
        present: true,
        fullVariantPresent: false,
        listedCount: 5,
        matchedCount: 3,
        topPagesMissing: [],
        staleEntries: ['https://x.com/old', 'https://x.com/archived'],
      },
    };
    const plan = buildFixPlan({ issues: [], checks: checksWithStaleOnly, pageTypeByUrl });
    const coverageAction = plan.actions.find((a) => a.id === 'check-llms-txt-coverage')!;
    expect(coverageAction).toBeDefined();
    expect(coverageAction.impactTier).toBe('low');
  });
});
