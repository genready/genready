import type { PreferenceIssue } from '@shared/aiUsagePreferences';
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

// pageType 'informational' carries PAGE_TYPE_WEIGHTS weight 1.0, so
// weightedImpact equals estimatedCount directly - keeps boundary arithmetic
// legible across every test below that uses it.
const sectionImpact = (estimatedCount: number, sectionSize: number = estimatedCount) => [
  {
    signature: 'informational:/x',
    label: 'Site',
    pageType: 'informational',
    prevalence: {
      estimatedCount,
      lowerCount: estimatedCount,
      upperCount: estimatedCount,
      confidence: 'exact' as const,
      sampled: estimatedCount,
      flagged: estimatedCount,
      sectionSize,
    },
  },
];

// A single informational-weight (1.0) section spanning the whole analysed
// site keeps totalWeightedPages numerically equal to totalPages, so
// share = estimatedCount / totalPages reads directly off the numbers below.
const site = (totalPages: number) => [
  {
    signature: 'informational:/x',
    skeleton: '/x',
    label: 'Site',
    pageType: 'informational',
    totalPages,
    sampleSize: totalPages,
    exampleUrls: [],
  },
];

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
        bot: 'OAI-SearchBot',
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
    const plan = buildFixPlan({ issues: [issue({})], checks, sections: null });
    const severities = plan.actions.map((a) => a.severity);
    expect(severities).toEqual(['critical', 'high', 'medium', 'medium', 'low']);
    expect(plan.actions[0].title).toContain('Unblock AI search bots');
    expect(plan.actions[1].title).toContain('llms.txt');
    expect(plan.actions[plan.actions.length - 1].source).toBe('site_check');
  });

  it('assigns impact tiers from severity and weighted impact (legacy path, no sections)', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks, sections: null });
    expect(plan.actions[0].impactTier).toBe('high'); // critical is always high tier
    const fillerAction = plan.actions.find((a) => a.title.includes('Filler'))!;
    // No sections passed -> legacy branch. 2 blog_post pages x weight 1.5 =
    // 3.0 weighted impact -> below the legacy medium threshold (12) -> low tier.
    expect(fillerAction.impactTier).toBe('low');
  });

  it('builds a plan from issues alone for legacy runs (checks null)', () => {
    const plan = buildFixPlan({ issues: [issue({})], checks: null, sections: null });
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
    const plan = buildFixPlan({ issues: [], checks: checksWithStaleOnly, sections: null });
    const coverageAction = plan.actions.find((a) => a.id === 'check-llms-txt-coverage')!;
    expect(coverageAction).toBeDefined();
    expect(coverageAction.impactTier).toBe('low');
  });

  it('derives weightedImpact from the extrapolated section total, not the capped example sample', () => {
    // Only 2 example pages ship on the issue (the cap that truncates the
    // real, possibly-hundreds-long list), but the section prevalence says
    // 1,240 blog posts actually carry this. If weightedImpact were computed
    // over examplePages (2 * blog_post weight 1.5 = 3.0), it would land well
    // under even the legacy medium threshold (12) and mislabel a high-impact
    // issue as low. Computed from bySection (1,240 * 1.5 = 1,860), it clears
    // every threshold correctly regardless of which branch judges it.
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
    const plan = buildFixPlan({ issues: [bigIssue], checks: null, sections: null });
    const fillerAction = plan.actions.find((a) => a.title.includes('Filler'))!;
    expect(fillerAction.impactTier).toBe('medium');
  });
});

describe('B2: fix-plan title honesty', () => {
  it('states an exact affected count as fact, with no tilde', () => {
    const exactIssue = issue({ confidence: 'exact', affectedPageCount: 12 });
    const plan = buildFixPlan({ issues: [exactIssue], checks: null, sections: null });
    const action = plan.actions.find((a) => a.source === 'issue')!;
    expect(action.title).toContain('(12 pages)');
    expect(action.title).not.toContain('~');
    expect(action.confidence).toBe('exact');
  });

  it('hedges an extrapolated affected count with a leading tilde, matching formatAffectedCount', () => {
    // Same shape the finding calls out: an extrapolated section total
    // rendered as if it were a measured fact ("Fix meta_description (1240
    // pages)") with no tilde, no confidence, no evidence.
    const extrapolatedIssue = issue({
      metric: 'meta_description',
      confidence: 'high',
      affectedPageCount: 1240,
    });
    const plan = buildFixPlan({ issues: [extrapolatedIssue], checks: null, sections: null });
    const action = plan.actions.find((a) => a.source === 'issue')!;
    expect(action.title).toBe('Fix meta_description (~1240 pages)');
    expect(action.confidence).toBe('high');
  });

  it('carries exact confidence unhedged on every site-check action', () => {
    const plan = buildFixPlan({ issues: [], checks, sections: null });
    for (const action of plan.actions) {
      expect(action.source).toBe('site_check');
      expect(action.confidence).toBe('exact');
      expect(action.title).not.toContain('~');
    }
  });
});

describe('impact tier discrimination at extrapolated scale (share of site)', () => {
  it('high severity at large share (>= 0.05) -> high', () => {
    const bigHigh = issue({ maxSeverity: 'high', bySection: sectionImpact(60, 1000) });
    const plan = buildFixPlan({ issues: [bigHigh], checks: null, sections: site(1000) });
    expect(plan.actions[0].impactTier).toBe('high');
  });

  it('high severity affecting only a handful of pages (< 0.05 share) -> medium', () => {
    const smallHigh = issue({ maxSeverity: 'high', bySection: sectionImpact(10, 1000) });
    const plan = buildFixPlan({ issues: [smallHigh], checks: null, sections: site(1000) });
    expect(plan.actions[0].impactTier).toBe('medium');
  });

  it('medium severity at large share (>= 0.2) -> medium', () => {
    const bigMedium = issue({ maxSeverity: 'medium', bySection: sectionImpact(250, 1000) });
    const plan = buildFixPlan({ issues: [bigMedium], checks: null, sections: site(1000) });
    expect(plan.actions[0].impactTier).toBe('medium');
  });

  it('medium severity at small share (< 0.2) -> low', () => {
    const smallMedium = issue({ maxSeverity: 'medium', bySection: sectionImpact(10, 1000) });
    const plan = buildFixPlan({ issues: [smallMedium], checks: null, sections: site(1000) });
    expect(plan.actions[0].impactTier).toBe('low');
  });

  it('critical severity at tiny share is still high - severity trumps scale', () => {
    const smallCritical = issue({ maxSeverity: 'critical', bySection: sectionImpact(1, 1000) });
    const plan = buildFixPlan({ issues: [smallCritical], checks: null, sections: site(1000) });
    expect(plan.actions[0].impactTier).toBe('high');
  });
});

describe('impact tier at real analysis shapes', () => {
  it('a 1,240-page section within a 13,919-page site is high impact (share ~= 0.089)', () => {
    const bigSection = issue({ maxSeverity: 'high', bySection: sectionImpact(1240, 1240) });
    const plan = buildFixPlan({ issues: [bigSection], checks: null, sections: site(13919) });
    expect(plan.actions[0].impactTier).toBe('high');
  });

  it('a 54-page section within the same 13,919-page site is medium impact (share ~= 0.004)', () => {
    const smallSection = issue({ maxSeverity: 'high', bySection: sectionImpact(54, 54) });
    const plan = buildFixPlan({ issues: [smallSection], checks: null, sections: site(13919) });
    expect(plan.actions[0].impactTier).toBe('medium');
  });

  it('a 20-page section within a 40-page site is high impact (round-2 regression)', () => {
    // This is the exact shape that broke under round 2's absolute thresholds:
    // a small site where an issue affects half of it should read as high
    // impact, not get stuck at 'medium' because 20 pages never clears an
    // absolute weighted-page bar tuned for domains with thousands of pages.
    const halfOfSmallSite = issue({ maxSeverity: 'high', bySection: sectionImpact(20, 20) });
    const plan = buildFixPlan({ issues: [halfOfSmallSite], checks: null, sections: site(40) });
    expect(plan.actions[0].impactTier).toBe('high');
  });

  it('legacy fallback (sections: null) uses the original absolute thresholds unchanged', () => {
    const highLegacy = issue({
      metric: 'High Legacy',
      maxSeverity: 'high',
      bySection: sectionImpact(6, 6), // weight 1.0 x 6 = 6, meets the legacy high bar
    });
    const mediumLegacy = issue({
      metric: 'Medium Legacy',
      maxSeverity: 'medium',
      bySection: sectionImpact(3, 3), // weight 1.0 x 3 = 3, well under the legacy medium bar (12)
    });
    const plan = buildFixPlan({
      issues: [highLegacy, mediumLegacy],
      checks: null,
      sections: null,
    });
    const high = plan.actions.find((a) => a.title.includes('High Legacy'))!;
    const medium = plan.actions.find((a) => a.title.includes('Medium Legacy'))!;
    expect(high.impactTier).toBe('high');
    expect(medium.impactTier).toBe('low');
  });

  it('critical severity stays high in the legacy branch too', () => {
    const tinyCritical = issue({ maxSeverity: 'critical', bySection: sectionImpact(1, 1) });
    const plan = buildFixPlan({ issues: [tinyCritical], checks: null, sections: null });
    expect(plan.actions[0].impactTier).toBe('high');
  });

  it('a section list summing to zero weighted pages falls back to legacy thresholds instead of dividing by zero', () => {
    const zeroSections = [
      {
        signature: 'informational:/x',
        skeleton: '/x',
        label: 'Empty',
        pageType: 'informational',
        totalPages: 0,
        sampleSize: 0,
        exampleUrls: [],
      },
    ];
    const tinyMedium = issue({ maxSeverity: 'medium', bySection: sectionImpact(1, 1) });
    expect(() => {
      const plan = buildFixPlan({ issues: [tinyMedium], checks: null, sections: zeroSections });
      // weightedImpact=1 is far under the legacy medium threshold (12). If the
      // zero-weighted-pages denominator were used unguarded, 1/0 = Infinity
      // would clear the 0.2 share bar and wrongly report 'medium' instead of
      // falling back to the legacy path.
      expect(plan.actions[0].impactTier).toBe('low');
    }).not.toThrow();
  });
});

describe('impact tier: unsectioned scanned pages in the denominator', () => {
  it('folds unsectioned scanned pages into totalWeightedPages so the share is not inflated', () => {
    // A free-plan-sized site: a 5-page section plus 5 pages the customer
    // pasted in manually during curation (no sectionId -> the '__none__'
    // bucket in domainIssuesAggregator.ts). Both populations were actually
    // scanned. Before this fix, only the 5 sectioned pages counted toward
    // totalWeightedPages, even though the '__none__' bySection entry's
    // findings still counted toward weightedImpact.
    const smallSiteIssue = issue({
      maxSeverity: 'medium',
      bySection: [
        {
          signature: 'informational:/x',
          label: 'Site',
          pageType: 'informational',
          prevalence: {
            estimatedCount: 1,
            lowerCount: 1,
            upperCount: 1,
            confidence: 'exact',
            sampled: 5,
            flagged: 1,
            sectionSize: 5,
          },
        },
        {
          signature: '__none__',
          label: 'Unsectioned pages',
          pageType: 'informational',
          prevalence: {
            estimatedCount: 0,
            lowerCount: 0,
            upperCount: 0,
            confidence: 'exact',
            sampled: 5,
            flagged: 0,
            // The number of unsectioned pages actually scanned for this
            // domain - the value this fix must add to the denominator.
            sectionSize: 5,
          },
        },
      ],
    });
    const plan = buildFixPlan({
      issues: [smallSiteIssue],
      checks: null,
      sections: site(5), // 5 sectioned pages, weighted 5 at informational weight 1.0
    });
    // weightedImpact = 1 (only the sectioned entry contributes; the
    // '__none__' entry contributes 0 here, matching the general case where
    // unsectioned pages still exist in the scan whether or not this
    // particular issue happens to be flagged on any of them).
    //
    // Corrected denominator: 5 (sections) + 5 (unsectioned) = 10 ->
    // share = 1/10 = 0.1, below the 0.2 medium threshold -> 'low'.
    // The buggy sections-only denominator (5) would give share 0.2, which
    // meets the threshold and wrongly promotes this to 'medium'.
    expect(plan.actions[0].impactTier).toBe('low');
  });

  it('regression guard: denominator and tiers are unchanged when no unsectioned pages exist', () => {
    // Same shape as the round-2 regression test above (20-page section on a
    // 40-page site, no '__none__' bySection entry anywhere) - pins that this
    // fix is inert when there is nothing to add to the denominator.
    const halfOfSmallSite = issue({ maxSeverity: 'high', bySection: sectionImpact(20, 20) });
    const plan = buildFixPlan({ issues: [halfOfSmallSite], checks: null, sections: site(40) });
    // unsectionedScannedPages finds no '__none__' entry -> 0 -> denominator
    // is exactly the sections-only total (40), unchanged from round 3.
    // Share = 20/40 = 0.5 -> 'high'.
    expect(plan.actions[0].impactTier).toBe('high');
  });

  it('reads the unsectioned count once across issues, not summed per issue', () => {
    // Two issues each carry a '__none__' bySection entry reporting the same
    // sectionSize (8) - exactly what computeDomainIssues actually produces,
    // since every '__none__' entry for a single call reads from one shared
    // scannedPerSection map, not a per-issue count. Summing across issues
    // would multiply a single domain-wide count of 8 unsectioned pages into
    // 16, which is the opposite failure from round 4's bug: instead of
    // dropping unsectioned pages from the denominator, it would over-count
    // them and crush every share toward zero.
    const noneEntry = (estimatedCount: number) => ({
      signature: '__none__',
      label: 'Unsectioned pages',
      pageType: 'informational',
      prevalence: {
        estimatedCount,
        lowerCount: estimatedCount,
        upperCount: estimatedCount,
        confidence: 'exact' as const,
        sampled: 8,
        flagged: estimatedCount,
        // The number of unsectioned pages actually scanned for this domain -
        // identical on both issues below, as it would be in a real analysis.
        sectionSize: 8,
      },
    });

    const targetIssue = issue({
      metric: 'Target Issue',
      maxSeverity: 'medium',
      bySection: [
        {
          signature: 'informational:/x',
          label: 'Site',
          pageType: 'informational',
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
        noneEntry(0),
      ],
    });
    const otherIssue = issue({
      metric: 'Other Issue',
      maxSeverity: 'low',
      bySection: [noneEntry(3)],
    });

    const plan = buildFixPlan({
      issues: [targetIssue, otherIssue],
      checks: null,
      sections: site(2), // 2 sectioned pages, weighted 2 at informational weight 1.0
    });

    const target = plan.actions.find((a) => a.title.includes('Target Issue'))!;
    // Correct denominator: 2 (sections) + 8 (unsectioned, counted once) = 10.
    // targetIssue's weightedImpact = 2 (only its sectioned entry contributes;
    // the '__none__' entry contributes 0 here). share = 2/10 = 0.2, which
    // meets the medium threshold -> 'medium'.
    //
    // If unsectionedScannedPages summed across both issues instead of taking
    // the first match, the denominator would be 2 + 8 + 8 = 18 -> share =
    // 2/18 = 0.111, below threshold -> wrongly 'low'.
    expect(target.impactTier).toBe('medium');
  });

  it('zero-denominator guard still holds when sections are null and there are no unsectioned pages', () => {
    const tinyMedium = issue({ maxSeverity: 'medium', bySection: sectionImpact(1, 1) });
    expect(() => {
      const plan = buildFixPlan({ issues: [tinyMedium], checks: null, sections: null });
      // sections: null and no '__none__' bySection entry anywhere ->
      // unsectionedScannedPages is 0 too, so totalWeightedPages is exactly 0
      // and buildFixPlan must take the legacy branch instead of computing
      // 1/0 (which would be Infinity and wrongly clear the share threshold).
      expect(plan.actions[0].impactTier).toBe('low');
    }).not.toThrow();
  });
});

// The point of `metric`: a consumer can join a site-scoped action back to the
// page-scoped finding for the same check. `title` is a human sentence and
// `id` is a slug, so neither is joinable.
describe('fix plan metric vocabulary', () => {
  it('carries the aggregated issue metric verbatim, not a slug or a sentence', () => {
    const plan = buildFixPlan({
      issues: [issue({ metric: 'Links to Sources', category: 'content' })],
      checks: null,
      sections: null,
    });
    const action = plan.actions.find((a) => a.source === 'issue')!;
    expect(action.metric).toBe('Links to Sources');
    expect(action.id).toBe('issue-links-to-sources');
    expect(action.title).toContain('Links to Sources');
  });

  it('gives every action a metric, whatever its source', () => {
    const checks = {
      version: 1,
      computedAt: new Date(0).toISOString(),
      aiAccess: {
        status: 'fail',
        robotsFound: true,
        bots: [{ bot: 'OAI-SearchBot', fullyBlocked: true, blockedSections: [] }],
        totalBlockedPages: 3,
        firewallBlockedPages: 0,
      },
      llmsTxt: { status: 'fail', present: false, topPagesMissing: [], staleEntries: [] },
      schemaConsistency: { status: 'pass', gaps: [] },
      agentStandards: { status: 'pass', detectedCount: 8, totalCount: 8, standards: [] },
    } as unknown as SiteChecks;

    const plan = buildFixPlan({
      issues: [issue({ metric: 'Filler Words' })],
      checks,
      sections: null,
    });

    expect(plan.actions.length).toBeGreaterThan(1);
    for (const action of plan.actions) {
      expect(action.metric, `action ${action.id} has no metric`).toBeTruthy();
    }
  });

  it('reuses the page-scoped metric string for a robots.txt block', () => {
    const checks = {
      version: 1,
      computedAt: new Date(0).toISOString(),
      aiAccess: {
        status: 'fail',
        robotsFound: true,
        bots: [{ bot: 'OAI-SearchBot', fullyBlocked: true, blockedSections: [] }],
        totalBlockedPages: 3,
        firewallBlockedPages: 0,
      },
      llmsTxt: { status: 'pass', present: true, topPagesMissing: [], staleEntries: [] },
      schemaConsistency: { status: 'pass', gaps: [] },
      agentStandards: { status: 'pass', detectedCount: 8, totalCount: 8, standards: [] },
    } as unknown as SiteChecks;

    const plan = buildFixPlan({ issues: [], checks, sections: null });
    const access = plan.actions.find((a) => a.id === 'check-ai-access')!;
    // 'AI Access Rules' is the exact string shared/fixChecklist.ts emits for
    // the same check on a single page.
    expect(access.metric).toBe('AI Access Rules');
  });
});

describe('fix-plan title wording', () => {
  it('says "1 page", not "1 pages"', () => {
    const plan = buildFixPlan({
      issues: [issue({ confidence: 'exact', affectedPageCount: 1 })],
      checks: null,
      sections: null,
    });
    const action = plan.actions.find((a) => a.source === 'issue')!;
    expect(action.title).toContain('(1 page)');
  });

  it('names a schema gap by its page type in words, with the right plural', () => {
    const oneGap: SiteChecks = {
      ...checks,
      schemaConsistency: {
        status: 'warn',
        gaps: [
          {
            pageType: 'blog_post',
            expectedType: 'SiteNavigationElement',
            withCount: 3,
            missingCount: 1,
            missingUrls: [],
          },
        ],
      },
    } as SiteChecks;
    const plan = buildFixPlan({ issues: [], checks: oneGap, sections: null });
    const action = plan.actions.find((a) => a.id.startsWith('check-schema'))!;
    expect(action.title).toBe('Add SiteNavigationElement schema to blog post pages (1 page)');
  });
});

describe('markdown for agents coverage actions', () => {
  const coverage = {
    checkedPages: 10,
    servedPages: 6,
    viaAlternatePages: 0,
    unknownPages: 0,
    failingPages: [{ url: 'https://x.com/a', reason: 'html_returned' as const }],
    failingPagesTotal: 4,
    varyMissingPages: ['https://x.com/b'],
    varyMissingTotal: 2,
    medianSavingsPct: 80,
  };
  const withMarkdown = (detected: boolean, cov = coverage): SiteChecks => ({
    ...checks,
    agentStandards: {
      status: 'pass',
      detectedCount: detected ? 1 : 0,
      totalCount: 8,
      standards: [
        {
          key: 'markdownNegotiation',
          label: 'Markdown for agents',
          detected,
          fix: 'Fix it.',
          coverage: cov,
        },
      ],
    },
  });

  it('adds coverage and Vary actions when the standard is detected', () => {
    const plan = buildFixPlan({ issues: [], checks: withMarkdown(true), sections: null });
    const coverageAction = plan.actions.find((a) => a.id === 'check-markdown-coverage')!;
    expect(coverageAction).toMatchObject({
      affectedPageCount: 4,
      verifyUrls: ['https://x.com/a'],
      fix: 'Fix it.',
    });
    const vary = plan.actions.find((a) => a.id === 'check-markdown-vary')!;
    expect(vary).toMatchObject({ affectedPageCount: 2, verifyUrls: ['https://x.com/b'] });
    expect(plan.actions.find((a) => a.id === 'check-agent-markdownnegotiation')).toBeUndefined();
  });

  it('uses the singular for one page in the problem text', () => {
    const one = {
      ...coverage,
      checkedPages: 1,
      servedPages: 0,
      failingPagesTotal: 1,
      varyMissingTotal: 1,
    };
    const plan = buildFixPlan({ issues: [], checks: withMarkdown(true, one), sections: null });
    expect(plan.actions.find((a) => a.id === 'check-markdown-coverage')!.problem).toBe(
      '1 of 1 page does not send a markdown version.',
    );
    expect(plan.actions.find((a) => a.id === 'check-markdown-vary')!.problem).toBe(
      '1 page sends markdown without Vary: Accept.',
    );
  });

  it('uses the plural for several pages in the problem text', () => {
    const plan = buildFixPlan({ issues: [], checks: withMarkdown(true), sections: null });
    expect(plan.actions.find((a) => a.id === 'check-markdown-coverage')!.problem).toBe(
      '4 of 10 pages do not send a markdown version.',
    );
    expect(plan.actions.find((a) => a.id === 'check-markdown-vary')!.problem).toBe(
      '2 pages send markdown without Vary: Accept.',
    );
  });

  it('keeps the original action id when the standard is not detected', () => {
    const plan = buildFixPlan({ issues: [], checks: withMarkdown(false), sections: null });
    expect(plan.actions.find((a) => a.id === 'check-agent-markdownnegotiation')).toBeDefined();
    expect(plan.actions.find((a) => a.id === 'check-markdown-coverage')).toBeUndefined();
  });

  it('adds nothing for full coverage without warnings', () => {
    const full = {
      ...coverage,
      failingPages: [],
      failingPagesTotal: 0,
      varyMissingPages: [],
      varyMissingTotal: 0,
    };
    const plan = buildFixPlan({ issues: [], checks: withMarkdown(true, full), sections: null });
    expect(plan.actions.filter((a) => a.id.startsWith('check-markdown-'))).toEqual([]);
  });
});

describe('AI usage preference problems', () => {
  const withIssues = (
    aiUsageIssues: PreferenceIssue[] | undefined,
    detected = true,
  ): SiteChecks => ({
    ...checks,
    agentStandards: {
      status: 'pass',
      detectedCount: detected ? 1 : 0,
      totalCount: 9,
      standards: [
        {
          key: 'aiUsagePreferences',
          label: 'AI usage preferences (Content Signals)',
          detected,
          fix: 'Add it.',
          aiUsageIssues,
        },
      ],
    },
  });

  it('adds one action for all problems, ranked by the worst one', () => {
    const plan = buildFixPlan({
      issues: [],
      checks: withIssues([
        { code: 'bad_value', severity: 'error', line: 3 },
        { code: 'between_agents', severity: 'error', line: 2 },
      ]),
      sections: null,
    });
    const action = plan.actions.find((a) => a.id === 'check-ai-usage-problems')!;
    expect(action).toMatchObject({
      severity: 'high',
      category: 'agent_readiness',
      metric: 'Content Signal Problems',
    });
    expect(action.problem).toContain('Line 2');
  });

  it('adds the problem action even when the standard is not detected', () => {
    const plan = buildFixPlan({
      issues: [],
      checks: withIssues([{ code: 'bad_field_name', severity: 'error', line: 2 }], false),
      sections: null,
    });
    expect(plan.actions.find((a) => a.id === 'check-ai-usage-problems')).toBeDefined();
    expect(plan.actions.find((a) => a.id === 'check-agent-aiusagepreferences')).toBeDefined();
  });

  it('adds nothing when there are no problems', () => {
    const plan = buildFixPlan({ issues: [], checks: withIssues([]), sections: null });
    expect(plan.actions.find((a) => a.id === 'check-ai-usage-problems')).toBeUndefined();
  });
});
