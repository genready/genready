import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The loader is the piece both fix-plan routes (dashboard and /api/v1) sit
 * on. Its contract is narrow but easy to get wrong in ways no route test
 * would notice: caching a plan for a run that is still moving, or resolving
 * "the domain's plan" to a run that never finished.
 */

const { mockComputeDomainIssues, mockBuildFixPlan, mockGetCached, mockSetCached } = vi.hoisted(
  () => ({
    mockComputeDomainIssues: vi.fn((_pages?: unknown) => []),
    mockBuildFixPlan: vi.fn(() => ({ actions: [], generatedAt: '2026-09-03T00:00:00.000Z' })),
    mockGetCached: vi.fn(() => null),
    mockSetCached: vi.fn(),
  }),
);

/** Mimics a drizzle query builder: chainable, and awaitable to `result`. */
function chain(result: unknown) {
  const obj: any = {
    from: vi.fn(() => obj),
    where: vi.fn(() => obj),
    orderBy: vi.fn(() => obj),
    limit: vi.fn(() => obj),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return obj;
}

const mockSelect = vi.fn();

vi.mock('../db', () => ({
  db: {
    get select() {
      return mockSelect;
    },
  },
}));

vi.mock('../services/domainIssuesAggregator', () => ({
  computeDomainIssues: mockComputeDomainIssues,
}));

vi.mock('../services/fixPlanService', () => ({
  buildFixPlan: mockBuildFixPlan,
  getCachedFixPlan: mockGetCached,
  setCachedFixPlan: mockSetCached,
}));

import { loadFixPlanForRun, findLatestCompleteRun } from '../services/siteFixPlanLoader';

const run = (over: Record<string, unknown> = {}) => ({
  id: 'run-1',
  domainId: 'dom-1',
  userId: 'user-1',
  status: 'complete',
  sections: null,
  siteChecks: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCached.mockReturnValue(null);
  mockBuildFixPlan.mockReturnValue({ actions: [], generatedAt: '2026-09-03T00:00:00.000Z' });
});

describe('loadFixPlanForRun', () => {
  it('returns the cached plan without touching the database', async () => {
    const cached = { actions: [], generatedAt: 'cached' };
    mockGetCached.mockReturnValue(cached as any);

    const plan = await loadFixPlanForRun(run() as any);

    expect(plan).toBe(cached);
    expect(mockSelect).not.toHaveBeenCalled();
    expect(mockBuildFixPlan).not.toHaveBeenCalled();
  });

  it('caches the plan for a complete run', async () => {
    mockSelect.mockReturnValueOnce(chain([]));
    await loadFixPlanForRun(run({ status: 'complete' }) as any);
    expect(mockSetCached).toHaveBeenCalledWith('run-1', expect.anything());
  });

  it('does not cache a run that is still moving', async () => {
    mockSelect.mockReturnValueOnce(chain([]));
    await loadFixPlanForRun(run({ status: 'analyzing' }) as any);
    expect(mockSetCached).not.toHaveBeenCalled();
  });

  it('joins each page to its report before aggregating', async () => {
    const pages = [
      {
        id: 'p1',
        url: 'https://x.com/',
        pageType: 'homepage',
        status: 'complete',
        sectionId: 's1',
        analysisReportId: 'r1',
      },
      {
        id: 'p2',
        url: 'https://x.com/a',
        pageType: 'blog_post',
        status: 'complete',
        sectionId: 's1',
        analysisReportId: null,
      },
    ];
    mockSelect.mockReturnValueOnce(chain(pages));
    mockSelect.mockReturnValueOnce(chain([{ id: 'r1', finalScores: {} }]));

    await loadFixPlanForRun(run() as any);

    const enriched = mockComputeDomainIssues.mock.calls[0][0] as any[];
    expect(enriched).toHaveLength(2);
    expect(enriched[0].report).toEqual({ id: 'r1', finalScores: {} });
    // A page whose analysis never produced a report must come through as
    // null rather than undefined; the aggregator branches on it.
    expect(enriched[1].report).toBeNull();
  });

  it('skips the report query entirely when no page has a report', async () => {
    mockSelect.mockReturnValueOnce(
      chain([{ id: 'p1', url: 'https://x.com/', status: 'failed', analysisReportId: null }]),
    );

    await loadFixPlanForRun(run() as any);

    expect(mockSelect).toHaveBeenCalledTimes(1);
  });
});

describe('findLatestCompleteRun', () => {
  it('returns the newest complete run for the domain', async () => {
    const latest = run({ id: 'run-9' });
    mockSelect.mockReturnValueOnce(chain([latest]));

    await expect(findLatestCompleteRun('dom-1')).resolves.toEqual(latest);
  });

  it('returns null when the domain has never finished a run', async () => {
    mockSelect.mockReturnValueOnce(chain([]));
    await expect(findLatestCompleteRun('dom-1')).resolves.toBeNull();
  });
});
