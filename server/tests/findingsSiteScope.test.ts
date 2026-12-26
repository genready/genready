import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockFindRunById, mockLoadFixPlanForRun, mockGetDomain, mockRecordScan } = vi.hoisted(
  () => ({
    mockFindRunById: vi.fn(),
    mockLoadFixPlanForRun: vi.fn(),
    mockGetDomain: vi.fn(),
    mockRecordScan: vi.fn(),
  }),
);

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../services/domainService', () => ({ getDomain: mockGetDomain }));
vi.mock('../services/siteFixPlanLoader', () => ({
  findRunById: mockFindRunById,
  loadFixPlanForRun: mockLoadFixPlanForRun,
}));
vi.mock('../services/findings/store', () => ({
  recordScan: mockRecordScan,
  ownerKeyForDomain: (id: string) => `domain:${id}`,
}));

const { mockMoveTrainingRow } = vi.hoisted(() => ({ mockMoveTrainingRow: vi.fn() }));
vi.mock('../services/findings/trainingRow', () => ({ moveTrainingRow: mockMoveTrainingRow }));

import { reconcileSiteAnalysisFindings } from '../services/findings/reconcileSiteAnalysis';
import { targetKey, siteTarget, normalizeTarget } from '../services/findings/fingerprint';

const RUN_ID = '33333333-3333-3333-3333-333333333333';
const DOMAIN_ID = '22222222-2222-2222-2222-222222222222';

describe('reconcileSiteAnalysisFindings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFindRunById.mockResolvedValue({ id: RUN_ID, userId: 'user-1', domainId: DOMAIN_ID });
    mockGetDomain.mockResolvedValue({ id: DOMAIN_ID, userId: 'user-1', hostname: 'example.com' });
    mockLoadFixPlanForRun.mockResolvedValue({ generatedAt: 'now', actions: [] });
    mockRecordScan.mockResolvedValue({
      inserts: [],
      statusChanges: [],
      touched: [],
      regressed: [],
      alertable: [],
      events: [],
    });
  });

  it('records a finished run against the domain, at site scope', async () => {
    const result = await reconcileSiteAnalysisFindings(RUN_ID);

    expect(result).toBe(await mockRecordScan.mock.results[0].value);
    expect(mockRecordScan).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        ownerKey: `domain:${DOMAIN_ID}`,
        target: siteTarget('https://example.com'),
        scope: 'site',
      }),
    );
  });

  it('moves an old row about training crawlers before it folds in the run', async () => {
    await reconcileSiteAnalysisFindings(RUN_ID);
    expect(mockMoveTrainingRow).toHaveBeenCalledWith({
      userId: 'user-1',
      domainId: DOMAIN_ID,
      runId: RUN_ID,
      origin: 'https://example.com',
    });
    expect(mockMoveTrainingRow.mock.invocationCallOrder[0]).toBeLessThan(
      mockRecordScan.mock.invocationCallOrder[0],
    );
  });

  it('names the rules of the checks that gave no answer', async () => {
    mockFindRunById.mockResolvedValue({
      id: RUN_ID,
      userId: 'user-1',
      domainId: DOMAIN_ID,
      siteChecks: {
        aiAccess: { status: 'error' },
        llmsTxt: { status: 'pass' },
        schemaConsistency: { status: 'pass' },
        agentStandards: { status: 'pass', standards: [] },
      },
    });

    await reconcileSiteAnalysisFindings(RUN_ID);

    const { uncheckedRules, undecided } = mockRecordScan.mock.calls[0][0];
    // robots.txt was not read, so its AI usage preferences are not known either.
    expect(undecided.size).toBe(1);
    expect(uncheckedRules).toContain('crawl.robots.ai_blocked');
    expect(uncheckedRules).not.toContain('content.schema.template_gap');
  });

  it('uses a target no page scan can collide with', async () => {
    await reconcileSiteAnalysisFindings(RUN_ID);

    const { target } = mockRecordScan.mock.calls[0][0];
    // The site's own findings live under one key; every page has its own, so a
    // site run and a page scan can never close each other's work.
    expect(targetKey(target)).not.toBe(targetKey(normalizeTarget('https://example.com')));
    expect(targetKey(target)).not.toBe(targetKey(normalizeTarget('https://example.com/pricing')));
  });

  it('does nothing for a run whose domain has gone', async () => {
    mockGetDomain.mockResolvedValue(null);

    await expect(reconcileSiteAnalysisFindings(RUN_ID)).resolves.toBeNull();

    expect(mockRecordScan).not.toHaveBeenCalled();
  });

  it('does nothing for a run it cannot find', async () => {
    mockFindRunById.mockResolvedValue(null);

    await expect(reconcileSiteAnalysisFindings(RUN_ID)).resolves.toBeNull();

    expect(mockRecordScan).not.toHaveBeenCalled();
  });
});
