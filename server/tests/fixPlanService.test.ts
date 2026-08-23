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
  bySection: [
    {
      signature: 'blog_post:/blog/{slug}',
      label: 'Blog posts',
      pageType: 'blog_post',
      prevalence: {
        estimatedCount: 2,
        lowerCount: 2,
        upperCount: 2,
        confidence: 'exact',
        sampled: 2,
        flagged: 2,
        sectionSize: 2,
      },
    },
  ],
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
  it('ranks critical site checks above medium issues and low agent standards last', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks });
    const severities = plan.actions.map((a) => a.severity);
    expect(severities).toEqual(['critical', 'high', 'medium', 'medium', 'low']);
    expect(plan.actions[0].title).toContain('Unblock AI crawlers');
    expect(plan.actions[1].title).toContain('llms.txt');
    expect(plan.actions[plan.actions.length - 1].source).toBe('site_check');
  });

  it('assigns impact tiers from severity and weighted impact', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks });
    expect(plan.actions[0].impactTier).toBe('high'); // critical is always high tier
    const fillerAction = plan.actions.find((a) => a.title.includes('Filler'))!;
    // 2 blog_post pages x weight 1.5 = 3.0 weighted impact -> below 300 -> low tier
    expect(fillerAction.impactTier).toBe('low');
  });

  it('builds a plan from issues alone for legacy runs (checks null)', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks: null });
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
    const plan = buildFixPlan({ issues: [], checks: checksWithStaleOnly });
    const coverageAction = plan.actions.find((a) => a.id === 'check-llms-txt-coverage')!;
    expect(coverageAction).toBeDefined();
    expect(coverageAction.impactTier).toBe('low');
  });

  it('derives impact tier from the extrapolated section total, not the capped example sample', () => {
    // Only 2 example pages ship on the issue (the cap that truncates the
    // real, possibly-hundreds-long list), but the section prevalence says
    // 1,240 blog posts actually carry this. If weightedImpact were computed
    // over examplePages (2 * blog_post weight 1.5 = 3.0), this would land
    // below the medium threshold (12) and mislabel a high-impact issue as
    // low. Computed from bySection (1,240 * 1.5 = 1,860), it clears the
    // threshold correctly.
    const bigIssue = issue({
      affectedPageCount: 1240,
      scannedPageCount: 12,
      confidence: 'high',
      bySection: [
        {
          signature: 'blog_post:/blog/{slug}',
          label: 'Blog posts',
          pageType: 'blog_post',
          prevalence: {
            estimatedCount: 1240,
            lowerCount: 950,
            upperCount: 1240,
            confidence: 'high',
            sampled: 12,
            flagged: 12,
            sectionSize: 1240,
          },
        },
      ],
      examplePages: [
        { reportId: 'r1', url: 'https://x.com/blog/a', severity: 'medium', problem: 'p' },
        { reportId: 'r2', url: 'https://x.com/blog/b', severity: 'medium', problem: 'p' },
      ],
    });
    const plan = buildFixPlan({ issues: [bigIssue], checks: null });
    const fillerAction = plan.actions.find((a) => a.title.includes('Filler'))!;
    expect(fillerAction.impactTier).toBe('medium');
  });
});

describe('impact tier discrimination at extrapolated scale', () => {
  // pageType 'informational' carries PAGE_TYPE_WEIGHTS weight 1.0, so
  // weightedImpact equals estimatedCount directly here - keeps the boundary
  // arithmetic legible.
  const sectionImpact = (estimatedCount: number) => [
    {
      signature: 'informational:/x',
      label: 'Informational',
      pageType: 'informational',
      prevalence: {
        estimatedCount,
        lowerCount: estimatedCount,
        upperCount: estimatedCount,
        confidence: 'exact' as const,
        sampled: estimatedCount,
        flagged: estimatedCount,
        sectionSize: estimatedCount,
      },
    },
  ];

  it('high severity at large scale (weightedImpact >= 100) -> high', () => {
    const bigHigh = issue({ maxSeverity: 'high', bySection: sectionImpact(150) });
    const plan = buildFixPlan({ issues: [bigHigh], checks: null });
    expect(plan.actions[0].impactTier).toBe('high');
  });

  it('high severity affecting only a handful of pages -> medium', () => {
    const smallHigh = issue({ maxSeverity: 'high', bySection: sectionImpact(5) });
    const plan = buildFixPlan({ issues: [smallHigh], checks: null });
    expect(plan.actions[0].impactTier).toBe('medium');
  });

  it('medium severity at large scale (weightedImpact >= 300) -> medium', () => {
    const bigMedium = issue({ maxSeverity: 'medium', bySection: sectionImpact(350) });
    const plan = buildFixPlan({ issues: [bigMedium], checks: null });
    expect(plan.actions[0].impactTier).toBe('medium');
  });

  it('medium severity at small scale -> low', () => {
    const smallMedium = issue({ maxSeverity: 'medium', bySection: sectionImpact(5) });
    const plan = buildFixPlan({ issues: [smallMedium], checks: null });
    expect(plan.actions[0].impactTier).toBe('low');
  });

  it('critical severity at small scale is still high - severity trumps scale', () => {
    const smallCritical = issue({ maxSeverity: 'critical', bySection: sectionImpact(1) });
    const plan = buildFixPlan({ issues: [smallCritical], checks: null });
    expect(plan.actions[0].impactTier).toBe('high');
  });
});
