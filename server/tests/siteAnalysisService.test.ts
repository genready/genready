import { describe, it, expect, vi } from 'vitest';

// DB is not used in pure-logic tests but the module imports it at top level
vi.mock('../db', () => ({ db: {} }));

import {
  PAGE_TYPE_WEIGHTS,
  sampleUrls,
  aggregateScores,
  ensureHomepageSampled,
  type ClassifiedUrl,
  type PageReportScores,
} from '../services/siteAnalysisService';

describe('sampleUrls', () => {
  const urls: ClassifiedUrl[] = [
    { url: 'https://e.com/', pageType: 'homepage' },
    ...Array.from({ length: 50 }, (_, i) => ({
      url: `https://e.com/blog/${i}`,
      pageType: 'blog_post' as const,
    })),
    ...Array.from({ length: 30 }, (_, i) => ({
      url: `https://e.com/products/${i}`,
      pageType: 'product' as const,
    })),
    ...Array.from({ length: 20 }, (_, i) => ({
      url: `https://e.com/info/${i}`,
      pageType: 'informational' as const,
    })),
  ];

  it('returns all urls when under the cap', () => {
    const result = sampleUrls(urls.slice(0, 10), 100);
    expect(result.length).toBe(10);
  });

  it('samples proportionally when over the cap', () => {
    const result = sampleUrls(urls, 25);
    expect(result.length).toBe(25);
    const counts = result.reduce<Record<string, number>>((acc, r) => {
      acc[r.pageType] = (acc[r.pageType] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts.homepage).toBeGreaterThan(0);
    expect(counts.blog_post).toBeGreaterThan(0);
    expect(counts.product).toBeGreaterThan(0);
  });

  it('prefers higher-weight types when rounding', () => {
    const result = sampleUrls(urls, 5);
    expect(result.length).toBe(5);
    expect(result.some((r) => r.pageType === 'homepage')).toBe(true);
  });

  it('returns empty array for empty input', () => {
    expect(sampleUrls([], 10)).toEqual([]);
  });
});

describe('aggregateScores', () => {
  it('computes weighted average by page type', () => {
    const reports: PageReportScores[] = [
      { pageType: 'homepage', overall: 100, content: 100, crawlability: 100 },
      { pageType: 'blog_post', overall: 50, content: 50, crawlability: 50 },
    ];
    const agg = aggregateScores(reports)!;
    const expectedOverall =
      (100 * PAGE_TYPE_WEIGHTS.homepage + 50 * PAGE_TYPE_WEIGHTS.blog_post) /
      (PAGE_TYPE_WEIGHTS.homepage + PAGE_TYPE_WEIGHTS.blog_post);
    expect(agg.overall).toBeCloseTo(expectedOverall, 2);
  });

  it('returns per-type breakdown', () => {
    const reports: PageReportScores[] = [
      { pageType: 'blog_post', overall: 60, content: 70, crawlability: 50 },
      { pageType: 'blog_post', overall: 40, content: 30, crawlability: 50 },
    ];
    const agg = aggregateScores(reports)!;
    expect(agg.byType.blog_post.overall).toBe(50);
    expect(agg.byType.blog_post.count).toBe(2);
  });

  it('gives no score without a page result', () => {
    expect(aggregateScores([])).toBeNull();
    expect(aggregateScores([], [{ signature: 's', totalPages: 5 }] as any)).toBeNull();
  });

  it('never gives 0 when the pages with a result are in no section', () => {
    const page = { pageType: 'informational', overall: 80, content: 70, crawlability: 90 } as const;
    const sections = [{ signature: 's', label: 's', pageType: 'blog_post', totalPages: 5 }] as any;
    expect(aggregateScores([{ ...page, sectionId: null }], sections)).toMatchObject({
      overall: 80,
      content: 70,
      crawlability: 90,
    });
  });
});

describe('aggregateScores with sections', () => {
  const sections = [
    {
      signature: 'blog_post:/blog/{slug}',
      skeleton: '/blog/{slug}',
      label: 'Blog posts',
      pageType: 'blog_post',
      totalPages: 1240,
      sampleSize: 2,
      exampleUrls: [],
    },
    {
      signature: 'informational:/{slug}',
      skeleton: '/{slug}',
      label: 'Top-level pages',
      pageType: 'informational',
      totalPages: 11,
      sampleSize: 2,
      exampleUrls: [],
    },
  ];

  const reports = [
    {
      pageType: 'blog_post' as const,
      overall: 50,
      content: 50,
      crawlability: 50,
      sectionId: 'blog_post:/blog/{slug}',
    },
    {
      pageType: 'blog_post' as const,
      overall: 50,
      content: 50,
      crawlability: 50,
      sectionId: 'blog_post:/blog/{slug}',
    },
    {
      pageType: 'informational' as const,
      overall: 90,
      content: 90,
      crawlability: 90,
      sectionId: 'informational:/{slug}',
    },
    {
      pageType: 'informational' as const,
      overall: 90,
      content: 90,
      crawlability: 90,
      sectionId: 'informational:/{slug}',
    },
  ];

  it('weights the domain score by real section size, not scan count', () => {
    const out = aggregateScores(reports, sections)!;
    // 1,240 blog posts at 50 must dominate 11 marketing pages at 90.
    expect(out.overall).toBeLessThan(60);
  });

  it('reports a per-section breakdown', () => {
    const out = aggregateScores(reports, sections)!;
    expect(out.bySection!['blog_post:/blog/{slug}'].overall).toBe(50);
    expect(out.bySection!['blog_post:/blog/{slug}'].totalPages).toBe(1240);
    expect(out.bySection!['informational:/{slug}'].label).toBe('Top-level pages');
  });

  it('still emits byType', () => {
    const out = aggregateScores(reports, sections)!;
    expect(out.byType.blog_post.count).toBe(2);
    expect(out.byType.informational.overall).toBe(90);
  });

  it('falls back to the legacy path when sections are absent', () => {
    const legacy = aggregateScores(reports)!;
    const nullSections = aggregateScores(reports, null)!;
    expect(legacy.overall).toBe(nullSections.overall);
    expect(legacy.bySection).toBeUndefined();
  });

  it('skips a section with zero scanned pages entirely, contributing no weight or score', () => {
    const unscannedSection = {
      signature: 'product:/shop/{slug}',
      skeleton: '/shop/{slug}',
      label: 'Product pages',
      pageType: 'product',
      totalPages: 5000,
      sampleSize: 0,
      exampleUrls: [],
    };
    const sectionsWithUnscanned = [...sections, unscannedSection];

    const outWithUnscanned = aggregateScores(reports, sectionsWithUnscanned)!;
    const outWithoutUnscanned = aggregateScores(reports, sections)!;

    // Omitted entirely, not present with zeros.
    expect(outWithUnscanned.bySection!['product:/shop/{slug}']).toBeUndefined();

    // A 5,000-page, high-weight section with no scanned pages must not move
    // the domain score at all -- not toward zero, not by any amount.
    expect(outWithUnscanned.overall).toBe(outWithoutUnscanned.overall);
  });
});

// The homepage carries weight 3.0 and is the page the report screenshots, so
// curation is not allowed to drop it.
describe('ensureHomepageSampled', () => {
  const discovered: ClassifiedUrl[] = [
    { url: 'https://x.com/', pageType: 'homepage' },
    { url: 'https://x.com/blog/a', pageType: 'blog_post' },
  ];

  it('adds the homepage when curation left it out', () => {
    const sampled: ClassifiedUrl[] = [{ url: 'https://x.com/blog/a', pageType: 'blog_post' }];
    const added = ensureHomepageSampled(sampled, 'x.com', discovered, 10);
    expect(added?.url).toBe('https://x.com/');
    expect(sampled.map((s) => s.url)).toContain('https://x.com/');
    expect(sampled).toHaveLength(2);
  });

  it('is a no-op when the homepage is already sampled', () => {
    const sampled: ClassifiedUrl[] = [{ url: 'https://x.com/', pageType: 'homepage' }];
    expect(ensureHomepageSampled(sampled, 'x.com', discovered, 10)).toBeNull();
    expect(sampled).toHaveLength(1);
  });

  it('synthesizes the homepage when discovery never found it', () => {
    const sampled: ClassifiedUrl[] = [{ url: 'https://x.com/blog/a', pageType: 'blog_post' }];
    const added = ensureHomepageSampled(sampled, 'x.com', [], 10);
    expect(added).toEqual({ url: 'https://x.com/', pageType: 'homepage' });
  });

  it('evicts the lowest-weighted page rather than exceeding the plan cap', () => {
    const sampled: ClassifiedUrl[] = [
      { url: 'https://x.com/landing', pageType: 'landing' },
      { url: 'https://x.com/legal', pageType: 'utility' },
    ];
    ensureHomepageSampled(sampled, 'x.com', discovered, 2);
    expect(sampled).toHaveLength(2);
    const urls = sampled.map((s) => s.url);
    expect(urls).toContain('https://x.com/');
    expect(urls).toContain('https://x.com/landing');
    expect(urls).not.toContain('https://x.com/legal'); // utility, weight 0.5
  });

  it('treats a bare origin with no trailing path as the homepage', () => {
    const sampled: ClassifiedUrl[] = [{ url: 'https://x.com', pageType: 'homepage' }];
    expect(ensureHomepageSampled(sampled, 'x.com', discovered, 10)).toBeNull();
  });

  it('does nothing without a hostname', () => {
    const sampled: ClassifiedUrl[] = [];
    expect(ensureHomepageSampled(sampled, '', discovered, 10)).toBeNull();
    expect(sampled).toHaveLength(0);
  });
});
