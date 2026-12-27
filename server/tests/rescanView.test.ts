import { describe, it, expect, vi, beforeEach } from 'vitest';

// The re-scan page shows only the re-scanned pages, with "fixed" or "still
// failing" for the issue. Finished reports are read once, not on every poll.

const { mockDb, mockPageIssueItem } = vi.hoisted(() => ({
  mockDb: { select: vi.fn() },
  mockPageIssueItem: vi.fn(),
}));

vi.mock('../db', () => ({ db: mockDb }));
vi.mock('../services/domainIssuesAggregator', () => ({ pageIssueItem: mockPageIssueItem }));
vi.mock('../services/siteAnalysisService', () => ({
  PAGE_TYPE_WEIGHTS: {},
  belongsToHost: () => true,
  startTargetedAnalysis: vi.fn(),
}));
vi.mock('../services/siteFixPlanLoader', () => ({ findLatestCompleteRun: vi.fn() }));

import { buildRescanView, clearRescanViewCache } from '../services/rescanView';

const createdAt = new Date('2026-10-08T15:00:00Z');
const run = (over: Record<string, unknown> = {}) =>
  ({
    id: 'sa-1',
    domainId: 'd-1',
    kind: 'rescan',
    status: 'complete',
    createdAt,
    aggregateScores: { overall: 95.6 },
    rescanOf: {
      baseRunId: 'sa-0',
      baseScore: 95.1,
      issue: { metric: 'Schema Markup', title: 'Schema Markup' },
      pages: [
        {
          url: 'https://x.com/b',
          before: { reportId: 'old-b', score: 84, hasIssue: true, problem: 'p' },
        },
        {
          url: 'https://x.com/c',
          before: { reportId: 'old-c', score: 80, hasIssue: true, problem: 'p' },
        },
      ],
    },
    ...over,
  }) as any;

const pages = [
  { url: 'https://x.com/a', status: 'complete', analysisReportId: 'r-a' },
  { url: 'https://x.com/b', status: 'complete', analysisReportId: 'r-b' },
  { url: 'https://x.com/c', status: 'complete', analysisReportId: 'r-c' },
];

function stub(reports: unknown[]) {
  mockDb.select
    .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(pages) }) })
    .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(reports) }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  clearRescanViewCache();
});

describe('buildRescanView', () => {
  it('lists only the re-scanned pages with a verdict each', async () => {
    stub([
      { id: 'r-b', status: 'complete', finalScores: { overall: 91.2 } },
      { id: 'r-c', status: 'complete', finalScores: { overall: 80 } },
    ]);
    mockPageIssueItem.mockImplementation((r: { id: string }) =>
      r.id === 'r-c' ? { metric: 'Schema Markup', problem: 'Still no schema' } : null,
    );

    const view = await buildRescanView(run());

    expect(view.pages.map((p) => [p.url, p.verdict, p.before?.score, p.after?.score])).toEqual([
      ['https://x.com/b', 'fixed', 84, 91],
      ['https://x.com/c', 'still_failing', 80, 80],
    ]);
    expect(view.pages[1].after?.problem).toBe('Still no schema');
    expect(view.otherPages).toBe(1);
    expect(view.siteScore).toEqual({ before: 95.1, after: 95.6 });
  });

  // The site report keeps the last good result of such a page.
  it('says that a page could not be checked when its old report was kept', async () => {
    const kept = pages.map((p) => (p.url.endsWith('/c') ? { ...p, analysisReportId: 'old-c' } : p));
    mockDb.select
      .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(kept) }) })
      .mockReturnValueOnce({
        from: () => ({
          where: () =>
            Promise.resolve([
              { id: 'r-b', status: 'complete', finalScores: { overall: 91 } },
              { id: 'old-c', status: 'complete', finalScores: { overall: 80 } },
            ]),
        }),
      });
    mockPageIssueItem.mockReturnValue(null);
    const view = await buildRescanView(run());
    expect(view.pages.map((p) => [p.verdict, p.after?.score])).toEqual([
      ['fixed', 91],
      ['error', undefined],
    ]);
  });

  it('reads each finished report once', async () => {
    stub([
      { id: 'r-b', status: 'complete', finalScores: { overall: 91 } },
      { id: 'r-c', status: 'complete', finalScores: { overall: 80 } },
    ]);
    mockPageIssueItem.mockReturnValue(null);
    await buildRescanView(run());

    mockDb.select.mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(pages) }) });
    const again = await buildRescanView(run());
    expect(mockDb.select).toHaveBeenCalledTimes(3); // pages, reports, pages
    expect(again.pages.every((p) => p.verdict === 'fixed')).toBe(true);
  });

  it('shows waiting and checking pages while the re-scan runs', async () => {
    mockDb.select.mockReturnValueOnce({
      from: () => ({
        where: () =>
          Promise.resolve([
            { url: 'https://x.com/b', status: 'running', analysisReportId: 'r-b' },
            { url: 'https://x.com/c', status: 'pending', analysisReportId: null },
          ]),
      }),
    });
    const view = await buildRescanView(run({ status: 'analyzing' }));
    expect(view.pages.map((p) => p.verdict)).toEqual(['checking', 'waiting']);
    expect(view.siteScore.after).toBeNull();
  });

  it('finds the re-scanned pages of an older run by report age', async () => {
    mockDb.select
      .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(pages) }) })
      .mockReturnValueOnce({
        from: () => ({
          where: () =>
            Promise.resolve([
              { id: 'r-a', createdAt: new Date('2026-10-01T00:00:00Z') },
              { id: 'r-b', createdAt: new Date('2026-10-08T15:00:05Z') },
              { id: 'r-c', createdAt: new Date('2026-10-01T00:00:00Z') },
            ]),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          where: () =>
            Promise.resolve([{ id: 'r-b', status: 'complete', finalScores: { overall: 90 } }]),
        }),
      });

    const view = await buildRescanView(run({ rescanOf: null }));
    expect(view.issue).toBeNull();
    expect(view.pages).toEqual([
      {
        url: 'https://x.com/b',
        verdict: 'checked',
        before: null,
        after: { reportId: 'r-b', score: 90, hasIssue: null, problem: null },
      },
    ]);
    expect(view.otherPages).toBe(2);
  });
});
