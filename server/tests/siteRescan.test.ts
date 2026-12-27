import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

// DOM-20 / decision B: a re-scan of the pages behind an issue no longer uses
// the weekly site analysis, has its own daily cap, and merges into the last
// complete run so the site report stays whole.

const { mockDb, mockFindLatestCompleteRun, mockStartTargeted, mockPageIssueItem } = vi.hoisted(
  () => ({
    mockDb: { select: vi.fn(), insert: vi.fn(), update: vi.fn() },
    mockFindLatestCompleteRun: vi.fn(),
    mockStartTargeted: vi.fn(),
    mockPageIssueItem: vi.fn(),
  }),
);

vi.mock('../db', () => ({ db: mockDb }));
vi.mock('../services/domainService', () => ({ findVerifiedDomainForUrl: vi.fn() }));
vi.mock('../services/siteFixPlanLoader', () => ({
  findLatestCompleteRun: mockFindLatestCompleteRun,
}));
vi.mock('../services/domainIssuesAggregator', () => ({ pageIssueItem: mockPageIssueItem }));
vi.mock('../services/siteAnalysisService', () => ({
  PAGE_TYPE_WEIGHTS: { blog_post: 1, product: 1.5, informational: 1 },
  belongsToHost: (url: string, host: string) => new URL(url).hostname === host,
  startTargetedAnalysis: mockStartTargeted,
}));

import { pageRescanState, planRescanPages, startRescan } from '../services/siteRescan';
import { canStartRescan, canStartSiteAnalysis } from '../services/usageService';

const dialect = new PgDialect();
const paramsOf = (where: unknown) => dialect.sqlToQuery(where as any).params;

/** Every report still exists, except the named ones. */
const reportsWithout = (...deleted: string[]) => ({ has: (id: string) => !deleted.includes(id) });

const base = (url: string, status: string, reportId: string | null = `r-${url}`) => ({
  url,
  pageType: 'blog_post',
  weight: '1.00',
  sectionId: 's1',
  status,
  analysisReportId: reportId,
});

beforeEach(() => vi.resetAllMocks());

describe('planRescanPages', () => {
  it('re-analyzes the chosen pages and copies every other result', () => {
    const plan = planRescanPages(
      [
        base('https://x.com/a', 'complete'),
        base('https://x.com/b', 'complete'),
        base('https://x.com/c', 'failed'),
      ],
      ['https://x.com/b'],
      () => 'blog_post',
      reportsWithout(),
    );

    expect(plan.pages).toHaveLength(3);
    expect(plan.pages.find((p) => p.url === 'https://x.com/b')).toMatchObject({
      status: 'pending',
      analysisReportId: null,
      sectionId: 's1',
    });
    expect(plan.pages.find((p) => p.url === 'https://x.com/a')).toMatchObject({
      status: 'complete',
      analysisReportId: 'r-https://x.com/a',
    });
    expect(plan).toMatchObject({ rescanned: 1, completed: 1, failed: 1 });
  });

  it('adds a page the base run did not have', () => {
    const plan = planRescanPages(
      [base('https://x.com/a', 'complete')],
      ['https://x.com/new'],
      () => 'product',
      reportsWithout(),
    );
    expect(plan.pages[1]).toMatchObject({
      url: 'https://x.com/new',
      pageType: 'product',
      weight: '1.5',
      status: 'pending',
    });
    expect(plan.rescanned).toBe(1);
  });

  it('drops base pages that never finished', () => {
    const plan = planRescanPages(
      [base('https://x.com/a', 'running')],
      [],
      () => 'blog_post',
      reportsWithout(),
    );
    expect(plan.pages).toEqual([]);
  });

  // Such a page counted as "could not be scanned", but nobody tried to scan it.
  it('drops a page whose report the user deleted, unless the user chose the page', () => {
    const pages = [base('https://x.com/a', 'complete'), base('https://x.com/b', 'complete')];
    const deleted = reportsWithout('r-https://x.com/a', 'r-https://x.com/b');
    const plan = planRescanPages(pages, ['https://x.com/b'], () => 'blog_post', deleted);
    expect(plan.pages.map((p) => [p.url, p.status])).toEqual([['https://x.com/b', 'pending']]);
    expect(plan).toMatchObject({ rescanned: 1, completed: 0, failed: 0 });
  });

  it('copies a failed page that never had a report', () => {
    const pages = [base('https://x.com/a', 'failed', null)];
    const plan = planRescanPages(pages, [], () => 'blog_post', reportsWithout());
    expect(plan).toMatchObject({ rescanned: 0, completed: 0, failed: 1 });
  });
});

function stubRescanQueries(active: unknown[], rescansToday: number) {
  const wheres: unknown[] = [];
  mockDb.select
    .mockReturnValueOnce({
      from: () => ({
        where: (w: unknown) => (wheres.push(w), { limit: () => Promise.resolve(active) }),
      }),
    })
    .mockReturnValueOnce({
      from: () => ({
        where: (w: unknown) => (wheres.push(w), Promise.resolve([{ count: rescansToday }])),
      }),
    });
  return wheres;
}

describe('canStartRescan', () => {
  const stubQueries = stubRescanQueries;

  it('is not part of the Free plan', async () => {
    const r = await canStartRescan({ userId: 'u', plan: 'free', domainId: 'd' });
    expect(r).toEqual({ allowed: false, reason: 'plan_does_not_include_site_analysis' });
  });

  it('waits while another run of the site is working', async () => {
    stubQueries([{ id: 'sa-1' }], 0);
    const r = await canStartRescan({ userId: 'u', plan: 'pro', domainId: 'd' });
    expect(r.reason).toBe('run_in_progress');
  });

  it('allows 10 re-scans a day, counting only re-scans', async () => {
    const wheres = stubQueries([], 9);
    expect((await canStartRescan({ userId: 'u', plan: 'pro', domainId: 'd' })).allowed).toBe(true);
    expect(paramsOf(wheres[1])).toContain('rescan');

    stubQueries([], 10);
    const r = await canStartRescan({ userId: 'u', plan: 'agency', domainId: 'd' });
    expect(r.reason).toBe('rescan_daily_cap_reached');
    expect(r.nextAvailable).toBeInstanceOf(Date);
  });
});

// Security audit run-3 (low): both checks looked up runs by domain id, and
// archiving then re-adding a site makes a new domain id, so the daily cap and
// the run-in-progress check started again from zero.
it('canStartRescan looks up runs of every domain row with the same hostname', async () => {
  const wheres = stubRescanQueries([], 0);
  await canStartRescan({ userId: 'user-1', plan: 'pro', domainId: 'domain-1' });
  for (const where of wheres) {
    const { sql, params } = dialect.sqlToQuery(where as any);
    expect(sql).toContain('in (select id from domains where user_id = $');
    expect(sql).toContain('(select hostname from domains where id = $');
    expect(params).toEqual(expect.arrayContaining(['user-1', 'domain-1']));
  }
});

describe('canStartSiteAnalysis', () => {
  it('counts only full runs toward the weekly limit', async () => {
    let where: unknown;
    mockDb.select.mockReturnValueOnce({
      from: () => ({
        where: (w: unknown) => (
          (where = w),
          { orderBy: () => ({ limit: () => Promise.resolve([]) }) }
        ),
      }),
    });
    expect((await canStartSiteAnalysis({ userId: 'u', plan: 'pro', domainId: 'd' })).allowed).toBe(
      true,
    );
    expect(paramsOf(where)).toContain('full');
  });
});

describe('startRescan', () => {
  function stubDomainAndPages(pages: unknown[], beforeReports: unknown[] = []) {
    mockDb.select
      .mockReturnValueOnce({
        from: () => ({
          where: () => Promise.resolve([{ id: 'd', userId: 'u', hostname: 'x.com' }]),
        }),
      })
      .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(pages) }) })
      .mockReturnValueOnce({
        from: () => ({
          where: () =>
            Promise.resolve(
              (pages as { analysisReportId: string }[]).map((p) => ({ id: p.analysisReportId })),
            ),
        }),
      })
      .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(beforeReports) }) });
    const inserted: { run?: any; pages?: any[] } = {};
    mockDb.insert
      .mockReturnValueOnce({
        values: (v: any) => (
          (inserted.run = v),
          { returning: () => Promise.resolve([{ id: 'sa-new' }]) }
        ),
      })
      .mockReturnValueOnce({ values: (v: any[]) => ((inserted.pages = v), Promise.resolve()) });
    return inserted;
  }

  it('merges into the last complete run', async () => {
    mockFindLatestCompleteRun.mockResolvedValue({
      id: 'sa-base',
      discoveredUrls: [{ url: 'https://x.com/a' }],
      selectedUrls: null,
      sampledUrls: null,
      sections: [{ id: 's1' }],
      pageTypeDistribution: { blog_post: 2 },
      aggregateScores: { overall: 95.06 },
    });
    const inserted = stubDomainAndPages(
      [base('https://x.com/a', 'complete'), base('https://x.com/b', 'complete')],
      [{ id: 'r-https://x.com/b', status: 'complete', finalScores: { overall: 83.6 } }],
    );

    mockPageIssueItem.mockReturnValue({ metric: 'Schema Markup', problem: 'No Article schema' });
    const result = await startRescan('u', 'd', ['https://x.com/b', 'https://other.com/z'], {
      metric: 'Schema Markup',
      title: 'Schema Markup',
    });

    expect(result).toEqual({ siteAnalysisId: 'sa-new', accepted: 1 });
    // The page's state before the re-scan, taken from its old report.
    expect(inserted.run.rescanOf).toEqual({
      baseRunId: 'sa-base',
      baseScore: 95.06,
      issue: { metric: 'Schema Markup', title: 'Schema Markup' },
      pages: [
        {
          url: 'https://x.com/b',
          before: {
            reportId: 'r-https://x.com/b',
            score: 84,
            hasIssue: true,
            problem: 'No Article schema',
          },
        },
      ],
    });
    expect(inserted.run).toMatchObject({
      kind: 'rescan',
      status: 'queued',
      totalPages: 2,
      completedPages: 1,
      failedPages: 0,
      sections: [{ id: 's1' }],
    });
    expect(inserted.pages?.map((p) => [p.url, p.status, p.siteAnalysisId])).toEqual([
      ['https://x.com/a', 'complete', 'sa-new'],
      ['https://x.com/b', 'pending', 'sa-new'],
    ]);
  });

  it('runs the pages alone, as a rescan, when no run has finished yet', async () => {
    mockFindLatestCompleteRun.mockResolvedValue(null);
    mockDb.select.mockReturnValueOnce({
      from: () => ({ where: () => Promise.resolve([{ id: 'd', userId: 'u', hostname: 'x.com' }]) }),
    });
    mockStartTargeted.mockResolvedValue({ siteAnalysisId: 'sa-t', accepted: 1 });
    let saved: any;
    mockDb.update.mockReturnValueOnce({
      set: (v: any) => ((saved = v), { where: () => Promise.resolve() }),
    });

    await startRescan('u', 'd', ['https://x.com/b']);
    expect(saved.rescanOf).toMatchObject({
      baseRunId: null,
      pages: [{ url: 'https://x.com/b', before: null }],
    });
    expect(mockStartTargeted).toHaveBeenCalledWith('u', 'd', ['https://x.com/b'], 25, 'rescan');
  });

  it('refuses another user’s site', async () => {
    mockDb.select.mockReturnValueOnce({
      from: () => ({
        where: () => Promise.resolve([{ id: 'd', userId: 'someone-else', hostname: 'x.com' }]),
      }),
    });
    await expect(startRescan('u', 'd', ['https://x.com/b'])).rejects.toThrow('domain not found');
  });
});

describe('pageRescanState', () => {
  it('knows nothing about the issue when the report has no result', () => {
    mockPageIssueItem.mockReturnValue({ problem: 'p' });
    expect(pageRescanState({ id: 'r', status: 'failed' }, 'Schema Markup')).toEqual({
      reportId: 'r',
      score: null,
      hasIssue: null,
      problem: null,
    });
    expect(pageRescanState({ id: 'r', status: 'complete' }, 'Schema Markup')).toMatchObject({
      hasIssue: true,
    });
  });
});
