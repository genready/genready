import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));

import { buildSectionSnapshots } from '../services/siteAnalysisService';

const u = (url: string, pageType: string) => ({ url, pageType });

describe('buildSectionSnapshots', () => {
  const urls = [
    ...Array.from({ length: 1240 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
    ...Array.from({ length: 11 }, (_, i) => u(`https://x.com/page-${i}`, 'informational')),
  ];

  it('reports the full discovered size as the extrapolation basis', () => {
    const blog = buildSectionSnapshots(urls).find((s) => s.pageType === 'blog_post')!;
    expect(blog.totalPages).toBe(1240);
  });

  it('suggests a sample size from the tier table', () => {
    const blog = buildSectionSnapshots(urls).find((s) => s.pageType === 'blog_post')!;
    expect(blog.sampleSize).toBe(12);
  });

  it('includes up to three example URLs', () => {
    const blog = buildSectionSnapshots(urls).find((s) => s.pageType === 'blog_post')!;
    expect(blog.exampleUrls).toHaveLength(3);
    for (const e of blog.exampleUrls) expect(e).toContain('/blog/');
  });

  it('omits the partial flag by default', () => {
    expect(buildSectionSnapshots(urls)[0].partial).toBeUndefined();
  });

  it('marks every section partial when asked', () => {
    for (const s of buildSectionSnapshots(urls, true)) expect(s.partial).toBe(true);
  });

  it('returns an empty array for no URLs', () => {
    expect(buildSectionSnapshots([])).toEqual([]);
  });
});

describe('targeted analysis sections', () => {
  it('marks every section partial so extrapolation is disabled', () => {
    const urls = Array.from({ length: 20 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post'));
    const snapshots = buildSectionSnapshots(urls, true);
    expect(snapshots.length).toBeGreaterThan(0);
    for (const s of snapshots) {
      expect(s.partial).toBe(true);
      expect(s.totalPages).toBeLessThanOrEqual(20);
    }
  });
});

// --- startTargetedAnalysis: genuine integration coverage (fix round 1) ----
// The two tests above exercise buildSectionSnapshots directly and would pass
// even if startTargetedAnalysis never called it. This block drives the real
// function through a stateful db mock (same shape as the one in
// siteAnalysisCuration.test.ts) and asserts on what actually gets persisted:
// the sections field on the inserted siteAnalyses row, and sectionId on each
// inserted siteAnalysisPages row. Assertion 3 below is the one that would
// catch a regression to `buildSectionSnapshots(classified, true)` -- it only
// bites because the input here is deliberately larger than planCap.
describe('startTargetedAnalysis persistence', () => {
  function makeDb(domainId: string, userId: string, hostname: string) {
    const insertedAnalyses: any[] = [];
    const insertedPages: any[] = [];
    let analysisIdCounter = 0;

    const db: any = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => Promise.resolve([{ id: domainId, userId, hostname }]),
        }),
      })),
      // Discriminate by payload shape (single row object vs array of rows)
      // rather than table identity: `vi.resetModules()` below gives the
      // dynamically re-imported service a fresh copy of
      // '@shared/schemas/domains', so the statically-imported siteAnalyses /
      // siteAnalysisPages table objects here would be different instances
      // from the ones the service actually passes to db.insert.
      insert: vi.fn(() => ({
        values: (payload: any) => {
          if (Array.isArray(payload)) {
            insertedPages.push(...payload);
            return Promise.resolve();
          }
          return {
            returning: () => {
              const id = `sa-${++analysisIdCounter}`;
              insertedAnalyses.push({ id, ...payload });
              return Promise.resolve([{ id }]);
            },
          };
        },
      })),
    };

    return { db, insertedAnalyses, insertedPages };
  }

  it('persists partial sections, a sectionId on every page row, and sampled-based totals', async () => {
    vi.resetModules();
    const domainId = 'd1';
    const userId = 'u1';
    const hostname = 'x.com';
    const { db, insertedAnalyses, insertedPages } = makeDb(domainId, userId, hostname);
    vi.doMock('../db', () => ({ db }));

    const { startTargetedAnalysis } = await import('../services/siteAnalysisService');

    // More URLs than planCap, so sampled is strictly smaller than classified --
    // this is what makes assertion 3 below a real regression guard rather than
    // a tautology (it would fail if sections were built from classified instead
    // of sampled).
    const planCap = 10;
    const urls = Array.from({ length: 40 }, (_, i) => `https://x.com/blog/p-${i}`);

    const result = await startTargetedAnalysis(userId, domainId, urls, planCap);

    expect(insertedAnalyses.length).toBe(1);
    const persisted = insertedAnalyses[0];

    // 1. Every persisted section is partial -- the actual extrapolation guard.
    expect(Array.isArray(persisted.sections)).toBe(true);
    expect(persisted.sections.length).toBeGreaterThan(0);
    for (const s of persisted.sections) expect(s.partial).toBe(true);

    // 2. Every inserted page row carries a non-null sectionId.
    expect(insertedPages.length).toBeGreaterThan(0);
    for (const p of insertedPages) expect(p.sectionId).not.toBeNull();

    // 3. Sampled is strictly smaller than classified/discovered, and each
    // snapshot's totalPages reflects that smaller, sampled basis.
    expect(persisted.sampledUrls.length).toBeLessThan(persisted.discoveredUrls.length);
    for (const s of persisted.sections) {
      expect(s.totalPages).toBeLessThanOrEqual(persisted.sampledUrls.length);
    }
    const totalPagesSum = persisted.sections.reduce((sum: number, s: any) => sum + s.totalPages, 0);
    expect(totalPagesSum).toBeLessThan(urls.length);

    // 4. The sum of per-section totalPages equals the number of inserted page
    // rows (every sampled URL lands in exactly one section).
    expect(totalPagesSum).toBe(insertedPages.length);

    expect(result.accepted).toBe(insertedPages.length);
  });
});
