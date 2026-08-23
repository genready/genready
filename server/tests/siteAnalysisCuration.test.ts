import { describe, it, expect, vi } from 'vitest';
import { allocateBudget, autoSampleSize, pickSample } from '../services/sectionSampler';
import { clusterSections } from '../services/sectionClusterer';

const u = (url: string, pageType: string) => ({ url, pageType });

// Exercises the exact composition submitSectionCuration performs, without a DB.
function planPages(
  urls: Array<{ url: string; pageType: string }>,
  planCap: number,
): { total: number; perSection: Map<string, number> } {
  const sections = clusterSections(urls);
  const { allocated } = allocateBudget(
    sections.map((s) => ({
      signature: s.signature,
      totalPages: s.urls.length,
      requested: autoSampleSize(s.urls.length),
      typeWeight: 1.5,
    })),
    planCap,
  );
  const perSection = new Map<string, number>();
  let total = 0;
  for (const s of sections) {
    const picked = pickSample(s, allocated.get(s.signature) ?? 0);
    perSection.set(s.signature, picked.length);
    total += picked.length;
  }
  return { total, perSection };
}

describe('section curation budgeting', () => {
  const bigSite = [
    ...Array.from({ length: 1240 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
    ...Array.from({ length: 3400 }, (_, i) => u(`https://x.com/shop/c${i % 20}/i-${i}`, 'product')),
    ...Array.from({ length: 54 }, (_, i) => u(`https://x.com/docs/api/d-${i}`, 'documentation')),
  ];

  it('never exceeds the free plan cap', () => {
    expect(planPages(bigSite, 10).total).toBeLessThanOrEqual(10);
  });

  it('covers every section at depth 1 on the free plan', () => {
    const { perSection } = planPages(bigSite, 10);
    for (const n of perSection.values()) expect(n).toBeGreaterThanOrEqual(1);
  });

  it('gives real depth on the pro plan', () => {
    const { total } = planPages(bigSite, 200);
    expect(total).toBeGreaterThan(30);
    expect(total).toBeLessThanOrEqual(200);
  });
});


// --- Compare-and-swap contract (fix round 1) -------------------------------
// The early ownership/status read in submitSectionCuration is a fast-path
// check for a clear error message, not the authorization for the write. The
// real authorization is the conditional
// `UPDATE ... WHERE id = ? AND status = 'awaiting_curation'` performed
// immediately before any siteAnalysisPages write. A concurrent second
// /curate call can pass the early read (both callers observe
// 'awaiting_curation') but only one can win the conditional update; the
// loser must throw and must never reach the delete/insert of page rows.
//
// This can't be exercised through a real Postgres row lock without a live
// database, which this suite deliberately avoids (see task brief: never
// connect to the DB in tests). Instead this drives a small stateful mock of
// `db` that tracks a single mutable `status` field exactly the way a real
// row would, and lets a test flip that field between the early read and the
// conditional update to simulate the concurrent winner. The assertion is on
// the resulting behavior contract: the loser throws, and `delete`/`insert`
// are never called. It is a genuine behavioral test of the ordering and the
// CAS guard, not a database integration test.
describe('submitSectionCuration compare-and-swap', () => {
  const discoveredUrls = Array.from({ length: 20 }, (_, i) => ({
    url: `https://x.com/blog/p-${i}`,
    pageType: 'blog_post',
  }));

  function makeDb(opts: { simulateConcurrentWinner: boolean }) {
    let status = 'awaiting_curation';
    let selectCall = 0;
    const deletedCalls: number[] = [];
    const insertedRows: any[] = [];

    const db = {
      select: vi.fn(() => {
        selectCall++;
        if (selectCall === 1) {
          // Snapshot returned to the early read. If simulating a race, the
          // underlying row transitions to 'queued' (another caller's
          // conditional update wins) in the window right after this read
          // returns, before our own conditional update runs below.
          const snapshot = {
            id: 'sa1',
            userId: 'u1',
            domainId: 'd1',
            status,
            discoveredUrls,
          };
          if (opts.simulateConcurrentWinner) status = 'queued';
          return { from: () => ({ where: () => Promise.resolve([snapshot]) }) };
        }
        return { from: () => ({ where: () => Promise.resolve([{ id: 'd1', hostname: 'x.com' }]) }) };
      }),
      update: vi.fn(() => ({
        set: (payload: any) => ({
          where: () => ({
            returning: () => {
              if (status !== 'awaiting_curation') return Promise.resolve([]);
              status = payload.status;
              return Promise.resolve([{ id: 'sa1' }]);
            },
          }),
        }),
      })),
      delete: vi.fn(() => {
        deletedCalls.push(1);
        return { where: () => Promise.resolve() };
      }),
      insert: vi.fn(() => ({
        values: (rows: any[]) => {
          insertedRows.push(...rows);
          return Promise.resolve();
        },
      })),
    };

    return { db, deletedCalls, insertedRows };
  }

  it('writes page rows when it wins the conditional update', async () => {
    vi.resetModules();
    const { db, deletedCalls, insertedRows } = makeDb({ simulateConcurrentWinner: false });
    vi.doMock('../db', () => ({ db }));

    const { submitSectionCuration } = await import('../services/siteAnalysisService');
    const sections = clusterSections(discoveredUrls as any);
    const realSignature = sections[0].signature;

    await submitSectionCuration('sa1', 'u1', [{ signature: realSignature, sampleSize: 5 }], [], 10);

    expect(deletedCalls.length).toBe(1);
    expect(insertedRows.length).toBeGreaterThan(0);
  });

  it('throws and never touches siteAnalysisPages when a concurrent call wins the race', async () => {
    vi.resetModules();
    const { db, deletedCalls, insertedRows } = makeDb({ simulateConcurrentWinner: true });
    vi.doMock('../db', () => ({ db }));

    const { submitSectionCuration } = await import('../services/siteAnalysisService');
    const sections = clusterSections(discoveredUrls as any);
    const realSignature = sections[0].signature;

    await expect(
      submitSectionCuration('sa1', 'u1', [{ signature: realSignature, sampleSize: 5 }], [], 10),
    ).rejects.toThrow('site analysis is no longer awaiting curation');

    // The loser must never delete or insert page rows -- the whole point of
    // moving the CAS ahead of the page-row writes.
    expect(deletedCalls.length).toBe(0);
    expect(insertedRows.length).toBe(0);
  });
});
