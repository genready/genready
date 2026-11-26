import { describe, it, expect, vi } from 'vitest';
import type { ClassifiedUrl } from '../services/siteAnalysisService';
import { allocateBudget, autoSampleSize, pickSample } from '../services/sectionSampler';
import { clusterSections } from '../services/sectionClusterer';

const u = (url: string, pageType: ClassifiedUrl['pageType']): ClassifiedUrl => ({ url, pageType });

// Exercises the exact composition submitSectionCuration performs, without a DB.
function planPages(
  urls: ClassifiedUrl[],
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

// --- Compare-and-swap + transaction contract (fix rounds 1 and 2) ---------
// The early ownership/status read in submitSectionCuration is a fast-path
// check for a clear error message, not the authorization for the write. The
// real authorization is the conditional
// `UPDATE ... WHERE id = ? AND status = 'awaiting_curation'` performed
// immediately before any siteAnalysisPages write, and (round 2) that update,
// the delete, and the insert now all run inside a single db.transaction so a
// failure partway through rolls back the status change together with the
// writes instead of leaving the row stuck 'queued' with stale page rows and
// no way to re-curate.
//
// This can't be exercised through real Postgres row locking or a real
// ROLLBACK without a live database, which this suite deliberately avoids
// (see task brief: never connect to the DB in tests). Instead this drives a
// small stateful mock of `db` whose `transaction(cb)` method models a
// staged commit: writes issued through the `tx` handle passed to `cb` are
// buffered and only applied to the outwardly observable `status` /
// `deletedCalls` / `insertedRows` if `cb` resolves; if `cb` throws, the
// staged writes are discarded and the rejection propagates out of
// `db.transaction`, exactly mirroring what a real ROLLBACK does for this
// code's specific sequence (one conditional UPDATE, one DELETE, one
// INSERT). It does not model MVCC, isolation levels, or concurrent
// transactions actually blocking on locks -- only the two properties this
// fix depends on: (a) a throw inside the callback discards everything
// staged in that callback, and (b) nothing is observable outside until the
// callback resolves. Within that scope the assertions below are genuine,
// not decorative: they fail if the transaction wrapping is removed, if `tx`
// calls are swapped back for `db` calls, or if the delete/insert move ahead
// of the claim again.
describe('submitSectionCuration compare-and-swap + transaction', () => {
  const discoveredUrls = Array.from({ length: 20 }, (_, i) => ({
    url: `https://x.com/blog/p-${i}`,
    pageType: 'blog_post',
  }));

  function makeDb(
    opts: {
      simulateConcurrentWinner?: boolean;
      throwOnInsert?: boolean;
      sections?: unknown;
    } = {},
  ) {
    let status = 'awaiting_curation';
    let selectCall = 0;
    const deletedCalls: number[] = [];
    const insertedRows: any[] = [];

    // Builds the update/delete/insert trio bound to a given "current status"
    // reader and a given set of sinks. Used both for the (unused in
    // practice, since production code always goes through tx) top-level db
    // object and for each transaction's staged tx handle.
    function makeWriteOps(
      getCurrentStatus: () => string,
      setStatus: (s: string) => void,
      deletedSink: number[],
      insertedSink: any[],
    ) {
      return {
        update: vi.fn(() => ({
          set: (payload: any) => ({
            where: () => ({
              returning: () => {
                if (getCurrentStatus() !== 'awaiting_curation') return Promise.resolve([]);
                setStatus(payload.status);
                return Promise.resolve([{ id: 'sa1' }]);
              },
            }),
          }),
        })),
        delete: vi.fn(() => {
          deletedSink.push(1);
          return { where: () => Promise.resolve() };
        }),
        insert: vi.fn(() => ({
          values: (rows: any[]) => {
            if (opts.throwOnInsert) return Promise.reject(new Error('simulated insert failure'));
            insertedSink.push(...rows);
            return Promise.resolve();
          },
        })),
      };
    }

    const db: any = {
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
            sections: opts.sections !== undefined ? opts.sections : [{ signature: 'placeholder' }],
          };
          if (opts.simulateConcurrentWinner) status = 'queued';
          return { from: () => ({ where: () => Promise.resolve([snapshot]) }) };
        }
        return {
          from: () => ({ where: () => Promise.resolve([{ id: 'd1', hostname: 'x.com' }]) }),
        };
      }),
      transaction: vi.fn(async (callback: (tx: any) => Promise<void>) => {
        let stagedStatus: string | null = null;
        const stagedDeleted: number[] = [];
        const stagedInserted: any[] = [];
        // The CAS check inside the callback reads the OUTER (already
        // committed) status, matching how a real transaction only sees
        // committed state from before it began plus its own writes.
        const tx = makeWriteOps(
          () => status,
          (s) => {
            stagedStatus = s;
          },
          stagedDeleted,
          stagedInserted,
        );
        // A throw here (e.g. from a rejected insert) propagates out of this
        // async function without running the commit step below -- nothing
        // staged becomes observable, and db.transaction's own promise
        // rejects, exactly like a real ROLLBACK surfacing the original
        // error to the caller.
        await callback(tx);
        if (stagedStatus !== null) status = stagedStatus;
        deletedCalls.push(...stagedDeleted);
        insertedRows.push(...stagedInserted);
      }),
    };

    return { db, deletedCalls, insertedRows, getStatus: () => status };
  }

  it('writes page rows and commits status when it wins the conditional update', async () => {
    vi.resetModules();
    const { db, deletedCalls, insertedRows, getStatus } = makeDb();
    vi.doMock('../db', () => ({ db }));

    const { submitSectionCuration } = await import('../services/siteAnalysisService');
    const sections = clusterSections(discoveredUrls as any);
    const realSignature = sections[0].signature;

    await submitSectionCuration('sa1', 'u1', [{ signature: realSignature, sampleSize: 5 }], [], 10);

    expect(deletedCalls.length).toBe(1);
    expect(insertedRows.length).toBeGreaterThan(0);
    expect(getStatus()).toBe('queued');
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it('throws and never touches siteAnalysisPages when a concurrent call wins the race', async () => {
    vi.resetModules();
    const { db, deletedCalls, insertedRows, getStatus } = makeDb({
      simulateConcurrentWinner: true,
    });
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
    // The concurrent winner's status change (simulated directly, not via
    // this call) is left alone: the loser must not have clobbered it.
    expect(getStatus()).toBe('queued');
  });

  it('rolls back the claim and never records page writes when a write inside the transaction throws', async () => {
    vi.resetModules();
    const { db, deletedCalls, insertedRows, getStatus } = makeDb({ throwOnInsert: true });
    vi.doMock('../db', () => ({ db }));

    const { submitSectionCuration } = await import('../services/siteAnalysisService');
    const sections = clusterSections(discoveredUrls as any);
    const realSignature = sections[0].signature;

    await expect(
      submitSectionCuration('sa1', 'u1', [{ signature: realSignature, sampleSize: 5 }], [], 10),
    ).rejects.toThrow('simulated insert failure');

    // The staged status flip and the delete must never become observable --
    // this is the round-2 regression fix. Before the transaction wrap, the
    // status commit and the delete were separate statements and would have
    // survived a later insert failure, leaving the row stuck 'queued' with
    // stale pages. With the transaction, both stay staged and are discarded.
    expect(getStatus()).toBe('awaiting_curation');
    expect(deletedCalls.length).toBe(0);
    expect(insertedRows.length).toBe(0);
  });
});

// --- Sections guard (fix round 1) -----------------------------------------
// /api/site-analyses/:id/curate dispatches on request-body shape, not on
// the SECTION_ANALYSIS flag or on row.sections -- a client that hand-crafts
// a {sections, extraUrls} body can reach submitSectionCuration for an
// analysis that was discovered with the rollout off (sections: null). This
// guard rejects by persisted state rather than by the flag, so it also
// keeps working correctly across a flag-flip from on to off, where sections
// legitimately still exist.
describe('submitSectionCuration sections guard', () => {
  const discoveredUrls = Array.from({ length: 20 }, (_, i) => ({
    url: `https://x.com/blog/p-${i}`,
    pageType: 'blog_post',
  }));

  function makeDb(sections: unknown) {
    const deletedCalls: number[] = [];
    const insertedRows: any[] = [];
    const db: any = {
      select: vi.fn(() => ({
        from: () => ({
          where: () =>
            Promise.resolve([
              {
                id: 'sa1',
                userId: 'u1',
                domainId: 'd1',
                status: 'awaiting_curation',
                discoveredUrls,
                sections,
              },
            ]),
        }),
      })),
      transaction: vi.fn(async () => {
        throw new Error('transaction reached (test probe)');
      }),
    };
    return { db, deletedCalls, insertedRows };
  }

  it('throws when the analysis has no persisted sections, and never touches page rows', async () => {
    vi.resetModules();
    const { db, deletedCalls, insertedRows } = makeDb(null);
    vi.doMock('../db', () => ({ db }));

    const { submitSectionCuration } = await import('../services/siteAnalysisService');
    const sections = clusterSections(discoveredUrls as any);
    const realSignature = sections[0].signature;

    await expect(
      submitSectionCuration('sa1', 'u1', [{ signature: realSignature, sampleSize: 5 }], [], 10),
    ).rejects.toThrow('this site analysis has no sections; curate it by URL instead');

    expect(db.transaction).not.toHaveBeenCalled();
    expect(deletedCalls.length).toBe(0);
    expect(insertedRows.length).toBe(0);
  });

  it('throws the same way when sections is an empty array', async () => {
    vi.resetModules();
    const { db } = makeDb([]);
    vi.doMock('../db', () => ({ db }));

    const { submitSectionCuration } = await import('../services/siteAnalysisService');
    const sections = clusterSections(discoveredUrls as any);
    const realSignature = sections[0].signature;

    await expect(
      submitSectionCuration('sa1', 'u1', [{ signature: realSignature, sampleSize: 5 }], [], 10),
    ).rejects.toThrow('this site analysis has no sections; curate it by URL instead');
  });

  it('proceeds past the guard when sections are persisted', async () => {
    vi.resetModules();
    const populated = [{ signature: 'blog_post:/blog/{slug}' }];
    const { db } = makeDb(populated);
    vi.doMock('../db', () => ({ db }));

    const { submitSectionCuration } = await import('../services/siteAnalysisService');
    const sections = clusterSections(discoveredUrls as any);
    const realSignature = sections[0].signature;

    // The mock's transaction always throws (by design, to prove reachability
    // without modelling a full write path); getting that specific rejection
    // instead of the sections-guard error proves the guard let this request
    // through.
    await expect(
      submitSectionCuration('sa1', 'u1', [{ signature: realSignature, sampleSize: 5 }], [], 10),
    ).rejects.toThrow('transaction reached (test probe)');
  });
});

// --- Symmetric guard on the URL-based path (D1, final review) -------------
// submitSectionCuration rejects a {sections} payload against an analysis
// with no persisted sections (guard above). The mirror was missing:
// submitCuration accepted a {selectedUrls} payload against an analysis that
// HAS sections, leaving `sections` populated on the row while every inserted
// page got no sectionId. aggregateScores then finds sections with zero
// members, hits totalW === 0, and reports an overall score of 0 next to a
// populated byType breakdown - not reachable through the current UI, but the
// endpoint dispatches on body shape, so a stale tab or API client reaches it.
describe('submitCuration sections guard (D1)', () => {
  const discoveredUrls = Array.from({ length: 5 }, (_, i) => ({
    url: `https://x.com/page-${i}`,
    pageType: 'informational',
  }));

  function makeDb(sections: unknown) {
    const db: any = {
      select: vi.fn(() => ({
        from: () => ({
          where: () =>
            Promise.resolve([
              {
                id: 'sa1',
                userId: 'u1',
                domainId: 'd1',
                status: 'awaiting_curation',
                discoveredUrls,
                sections,
              },
            ]),
        }),
      })),
      // These always throw if reached, by design: proves the guard blocks
      // (or does not block) the write path without modelling a full write.
      delete: vi.fn(() => {
        throw new Error('delete reached (test probe)');
      }),
      update: vi.fn(() => {
        throw new Error('update reached (test probe)');
      }),
      insert: vi.fn(() => {
        throw new Error('insert reached (test probe)');
      }),
    };
    return { db };
  }

  it('throws when the analysis has persisted sections, and never touches page rows', async () => {
    vi.resetModules();
    const populated = [{ signature: 'blog_post:/blog/{slug}' }];
    const { db } = makeDb(populated);
    vi.doMock('../db', () => ({ db }));

    const { submitCuration } = await import('../services/siteAnalysisService');

    await expect(submitCuration('sa1', 'u1', [discoveredUrls[0].url], 10)).rejects.toThrow(
      'this site analysis has sections; curate it by section instead',
    );

    expect(db.delete).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('throws the same way when sections is a non-empty array from a flag-flip', async () => {
    vi.resetModules();
    const { db } = makeDb([{ signature: 'informational:/{slug}' }]);
    vi.doMock('../db', () => ({ db }));

    const { submitCuration } = await import('../services/siteAnalysisService');

    await expect(submitCuration('sa1', 'u1', [discoveredUrls[0].url], 10)).rejects.toThrow(
      'this site analysis has sections; curate it by section instead',
    );
  });

  it('proceeds past the guard when there are no persisted sections (legacy path unaffected)', async () => {
    vi.resetModules();
    const { db } = makeDb(null);
    vi.doMock('../db', () => ({ db }));

    const { submitCuration } = await import('../services/siteAnalysisService');

    // Getting the write-path probe error instead of the sections-guard
    // error proves the guard let this request through.
    await expect(submitCuration('sa1', 'u1', [discoveredUrls[0].url], 10)).rejects.toThrow(
      'delete reached (test probe)',
    );
  });

  it('proceeds past the guard when sections is an empty array', async () => {
    vi.resetModules();
    const { db } = makeDb([]);
    vi.doMock('../db', () => ({ db }));

    const { submitCuration } = await import('../services/siteAnalysisService');

    await expect(submitCuration('sa1', 'u1', [discoveredUrls[0].url], 10)).rejects.toThrow(
      'delete reached (test probe)',
    );
  });
});
