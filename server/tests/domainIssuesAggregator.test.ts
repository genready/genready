import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));

import {
  computeDomainIssues,
  sortIssues,
  type PageWithReport,
  type AggregatedIssue,
} from '../services/domainIssuesAggregator';

function fakeReport(contentScore: number): any {
  return {
    id: 'r-' + Math.random().toString(36).slice(2, 8),
    status: 'complete',
    deterministicData: {
      crawlability_analysis: {
        overallScore: 100,
        gates: { paywall: false, waf: false },
      },
      technicalTrust: { hasMetaDescription: true, hasCanonical: true },
      schemaAnalysis: { present: true, types: ['Article'], valid: true },
    },
    finalScores: {
      overall: contentScore,
      content_score: contentScore,
      crawlability_score: 100,
    },
    contentSignals: {
      entityRatio: 0.05,
      densityScore: 5,
    },
  };
}

describe('computeDomainIssues', () => {
  it('returns empty array for empty input', () => {
    expect(computeDomainIssues([])).toEqual([]);
  });

  it('returns empty array when no page has a report', () => {
    const pages: PageWithReport[] = [
      { id: 'p1', url: 'https://a.com/', pageType: 'homepage', status: 'complete', report: null },
    ];
    expect(computeDomainIssues(pages)).toEqual([]);
  });

  it('aggregates issues with valid shape', () => {
    const pages: PageWithReport[] = [
      {
        id: 'p1',
        url: 'https://a.com/post1',
        pageType: 'blog_post',
        status: 'complete',
        report: fakeReport(30),
      },
      {
        id: 'p2',
        url: 'https://a.com/post2',
        pageType: 'blog_post',
        status: 'complete',
        report: fakeReport(40),
      },
    ];
    const issues = computeDomainIssues(pages);
    for (const issue of issues) {
      expect(issue.affectedPageCount).toBeGreaterThan(0);
      expect(issue.examplePages.length).toBe(issue.affectedPageCount);
      expect(['content', 'crawlability']).toContain(issue.category);
      expect(['critical', 'high', 'medium', 'low']).toContain(issue.maxSeverity);
    }
  });
});

describe('sortIssues', () => {
  it('sorts by severity (critical first) then by count desc', () => {
    const makeIssue = (
      metric: string,
      category: 'content' | 'crawlability',
      maxSeverity: AggregatedIssue['maxSeverity'],
      count: number,
    ): AggregatedIssue => ({
      metric,
      category,
      maxSeverity,
      affectedPageCount: count,
      scannedPageCount: count,
      confidence: 'exact',
      bySection: [],
      examplePages: [],
      commonFix: '',
      commonProblem: '',
    });

    const out = sortIssues([
      makeIssue('B', 'content', 'medium', 10),
      makeIssue('A', 'content', 'critical', 2),
      makeIssue('C', 'content', 'critical', 5),
      makeIssue('D', 'crawlability', 'high', 20),
    ]);
    expect(out.map((i) => i.metric)).toEqual(['C', 'A', 'D', 'B']);
  });
});

describe('section-scoped extrapolation', () => {
  const sections = [
    {
      signature: 'blog_post:/blog/{slug}',
      skeleton: '/blog/{slug}',
      label: 'Blog posts',
      pageType: 'blog_post',
      totalPages: 1240,
      sampleSize: 12,
      exampleUrls: [],
    },
  ];

  function pagesWithIssue(count: number, sampled: number) {
    return Array.from({ length: sampled }, (_, i) => ({
      id: `p${i}`,
      url: `https://x.com/blog/p-${i}`,
      pageType: 'blog_post',
      status: 'complete',
      sectionId: 'blog_post:/blog/{slug}',
      report: i < count ? fakeReport(10) : fakeReport(100),
    }));
  }

  it('extrapolates a unanimous finding to the whole section', () => {
    const worst = computeDomainIssues(pagesWithIssue(12, 12) as any, sections as any)[0];
    expect(worst.affectedPageCount).toBe(1240);
    expect(worst.scannedPageCount).toBe(12);
    expect(worst.confidence).toBe('high');
  });

  it('exposes example pages rather than a complete list', () => {
    const worst = computeDomainIssues(pagesWithIssue(12, 12) as any, sections as any)[0];
    expect(worst.examplePages.length).toBeLessThanOrEqual(12);
    expect(worst.examplePages[0].url).toContain('/blog/');
  });

  it('never extrapolates a partial section', () => {
    const partial = [{ ...sections[0], totalPages: 12, partial: true as const }];
    const worst = computeDomainIssues(pagesWithIssue(12, 12) as any, partial as any)[0];
    expect(worst.affectedPageCount).toBe(12);
    expect(worst.confidence).toBe('exact');
  });

  it('falls back to scanned counts when sections are absent', () => {
    const worst = computeDomainIssues(pagesWithIssue(12, 12) as any)[0];
    expect(worst.affectedPageCount).toBe(12);
    expect(worst.confidence).toBe('exact');
  });

  it('keeps each section independent', () => {
    const two = [
      ...sections,
      {
        signature: 'product:/shop/{slug}',
        skeleton: '/shop/{slug}',
        label: 'Products',
        pageType: 'product',
        totalPages: 3400,
        sampleSize: 1,
        exampleUrls: [],
      },
    ];
    // Only blog pages carry the issue; the single product page is clean.
    const pages = [
      ...pagesWithIssue(12, 12),
      {
        id: 'sp0',
        url: 'https://x.com/shop/a',
        pageType: 'product',
        status: 'complete',
        sectionId: 'product:/shop/{slug}',
        report: fakeReport(100),
      },
    ];
    // Assert per section, not on the rolled-up total: a metric that genuinely
    // appears in two sections SHOULD sum across both. What must never happen is
    // one section's finding borrowing another section's size.
    for (const issue of computeDomainIssues(pages as any, two as any)) {
      for (const impact of issue.bySection) {
        expect(impact.prevalence.estimatedCount).toBeLessThanOrEqual(impact.prevalence.sectionSize);
        if (impact.signature === 'blog_post:/blog/{slug}') {
          expect(impact.prevalence.sectionSize).toBe(1240);
        }
      }
    }
  });

  function failedPages(count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: `fail${i}`,
      url: `https://x.com/blog/failed-${i}`,
      pageType: 'blog_post',
      status: 'failed',
      sectionId: 'blog_post:/blog/{slug}',
      report: null,
    }));
  }

  it('B1: does not let failed rows inflate the sampled denominator', () => {
    // 6 pages actually scanned (and all flagged) + 6 failed rows that never
    // produced a report. The denominator must be 6, not 12 - matches the
    // finding's own numbers: 6/6 against a 1240-page section extrapolates to
    // ~1240 at medium confidence. If failed rows counted toward the
    // denominator (6 flagged / 12 sampled) it would read ~620 instead.
    const pages = [...pagesWithIssue(6, 6), ...failedPages(6)];
    const worst = computeDomainIssues(pages as any, sections as any)[0];
    expect(worst.affectedPageCount).toBe(1240);
    expect(worst.confidence).toBe('medium');
  });

  it('B1: failed rows filling out a fully-queued section do not falsely yield exact confidence', () => {
    const smallSection = [{ ...sections[0], totalPages: 6, sampleSize: 6 }];
    // 6 rows queued total (matches sectionSize), but only 3 actually completed.
    const pages = [...pagesWithIssue(3, 3), ...failedPages(3)];
    const worst = computeDomainIssues(pages as any, smallSection as any)[0];
    expect(worst.scannedPageCount).toBe(3);
    expect(worst.confidence).not.toBe('exact');
  });
});

describe('unsectioned buckets (A2)', () => {
  it('does not emit a bySection entry for pages with no real section', () => {
    const pages = [
      {
        id: 'p1',
        url: 'https://a.com/post1',
        pageType: 'blog_post',
        status: 'complete',
        sectionId: null,
        report: fakeReport(10),
      },
      {
        id: 'p2',
        url: 'https://a.com/post2',
        pageType: 'blog_post',
        status: 'complete',
        sectionId: null,
        report: fakeReport(15),
      },
    ];
    const issues = computeDomainIssues(pages as any);
    expect(issues.length).toBeGreaterThan(0);
    for (const issue of issues) {
      expect(issue.bySection).toEqual([]);
      // Counts still aggregate even though no evidence line is rendered.
      expect(issue.affectedPageCount).toBeGreaterThan(0);
      expect(issue.scannedPageCount).toBeGreaterThan(0);
    }
  });
});

describe('example page distribution (B4)', () => {
  const sections = [
    {
      signature: 'blog_post:/blog/{slug}',
      skeleton: '/blog/{slug}',
      label: 'Blog posts',
      pageType: 'blog_post',
      totalPages: 100,
      sampleSize: 20,
      exampleUrls: [],
    },
    {
      signature: 'product:/shop/{slug}',
      skeleton: '/shop/{slug}',
      label: 'Products',
      pageType: 'product',
      totalPages: 100,
      sampleSize: 20,
      exampleUrls: [],
    },
    {
      signature: 'docs:/docs/{slug}',
      skeleton: '/docs/{slug}',
      label: 'Docs',
      pageType: 'docs',
      totalPages: 100,
      sampleSize: 20,
      exampleUrls: [],
    },
  ];

  function badPages(section: string, prefix: string, count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: `${prefix}${i}`,
      url: `https://x.com/${prefix}-${i}`,
      pageType: section,
      status: 'complete',
      sectionId: sections.find((s) => s.pageType === section)!.signature,
      report: fakeReport(10),
    }));
  }

  it('gives every contributing section at least one example instead of filling first-come', () => {
    // First section alone has enough flagged pages to consume the whole cap.
    const pages = [
      ...badPages('blog_post', 'blog', 20),
      ...badPages('product', 'shop', 5),
      ...badPages('docs', 'docs', 5),
    ];
    const worst = computeDomainIssues(pages as any, sections as any)[0];
    const urlsBySection = {
      blog: worst.examplePages.filter((e) => e.url.includes('/blog-')).length,
      shop: worst.examplePages.filter((e) => e.url.includes('/shop-')).length,
      docs: worst.examplePages.filter((e) => e.url.includes('/docs-')).length,
    };
    expect(urlsBySection.blog).toBeGreaterThan(0);
    expect(urlsBySection.shop).toBeGreaterThan(0);
    expect(urlsBySection.docs).toBeGreaterThan(0);
    expect(worst.examplePages.length).toBeLessThanOrEqual(25);
  });
});

describe('site-wide robots.txt items', () => {
  it('leaves AI usage preference items to the site check, so the fix plan lists them once', () => {
    const withPrefs = () => {
      const report = fakeReport(30);
      report.deterministicData.agent_readiness_analysis = {
        aiUsagePreferences: {
          status: 'not_detected',
          details: {
            issues: [
              { code: 'missing', severity: 'warn' },
              { code: 'bad_value', severity: 'error', line: 3 },
            ],
          },
        },
      };
      return report;
    };
    const pages: PageWithReport[] = ['a', 'b'].map((p) => ({
      id: p,
      url: `https://a.com/${p}`,
      pageType: 'blog_post',
      status: 'complete',
      report: withPrefs(),
    }));
    const metrics = computeDomainIssues(pages).map((i) => i.metric);
    expect(metrics).not.toContain('AI Usage Preferences');
    expect(metrics).not.toContain('Content Signal Problems');
  });
});

describe('a page without a result', () => {
  // The report of a failed scan is empty, so every check would read as missing.
  it.each(['failed', 'cancelled'])('gives no issues when its report is %s', (status) => {
    const page = (id: string, report: any): PageWithReport => ({
      id,
      url: `https://a.com/${id}`,
      pageType: 'blog_post',
      status: 'complete',
      report,
    });
    const scanned = page('ok', fakeReport(30));
    const unscanned = page('bad', { id: 'r-bad', status, deterministicData: null });

    expect(computeDomainIssues([unscanned])).toEqual([]);
    expect(computeDomainIssues([scanned, unscanned])).toEqual(computeDomainIssues([scanned]));
  });
});
