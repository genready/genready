import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetAnalysisReport, mockTransform, mockRecordScan, mockResolveOwnerKey, mockNotify } =
  vi.hoisted(() => ({
    mockGetAnalysisReport: vi.fn(),
    mockTransform: vi.fn(),
    mockRecordScan: vi.fn(),
    mockResolveOwnerKey: vi.fn(),
    mockNotify: vi.fn(),
  }));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetAnalysisReport } }));
vi.mock('../utils/apiResponseTransformer', () => ({ transformReportForApi: mockTransform }));
vi.mock('../services/findings/store', () => ({
  recordScan: mockRecordScan,
  resolveOwnerKey: mockResolveOwnerKey,
}));
vi.mock('../services/webhookService', () => ({ notifyFindingsRegressed: mockNotify }));

import { reconcileReportFindings } from '../services/findings/reconcileReport';

const REPORT_ID = '11111111-1111-1111-1111-111111111111';
const PAGE = 'https://example.com/pricing';

const regressedFinding = {
  id: 'crawl.robots.ai_blocked~a1b2',
  ruleId: 'crawl.robots.ai_blocked',
  metric: 'AI Access Rules',
  severity: 'high',
  fingerprint: 'fp1:aaaa',
};

function emptyResult(overrides: Record<string, unknown> = {}) {
  return {
    inserts: [],
    statusChanges: [],
    touched: [],
    regressed: [],
    alertable: [],
    events: [],
    ...overrides,
  };
}

describe('reconcileReportFindings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: PAGE,
      finalScores: { apiScope: 'full', apiKeyId: 'key-1' },
    });
    mockTransform.mockReturnValue({ findings: [] });
    mockResolveOwnerKey.mockResolvedValue('origin:https://example.com');
    mockRecordScan.mockResolvedValue(emptyResult());
  });

  it('folds a finished scan into the stored state, scoped to the page it scanned', async () => {
    await reconcileReportFindings(REPORT_ID);

    expect(mockRecordScan).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        ownerKey: 'origin:https://example.com',
        target: PAGE,
        scope: 'full',
        reportId: REPORT_ID,
      }),
    );
  });

  it('normalizes the target, so one page keeps one history', async () => {
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://EXAMPLE.com/pricing/#top',
      finalScores: { apiScope: 'full' },
    });

    await reconcileReportFindings(REPORT_ID);

    expect(mockRecordScan).toHaveBeenCalledWith(expect.objectContaining({ target: PAGE }));
  });

  it('carries the scan scope through, so a narrow scan closes nothing it did not check', async () => {
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: PAGE,
      finalScores: { apiScope: 'crawlability' },
    });

    await reconcileReportFindings(REPORT_ID);

    expect(mockRecordScan).toHaveBeenCalledWith(expect.objectContaining({ scope: 'crawlability' }));
  });

  it('has nobody to remember for on an anonymous scan', async () => {
    mockGetAnalysisReport.mockResolvedValue({ id: REPORT_ID, url: PAGE, userId: null });

    await reconcileReportFindings(REPORT_ID);

    expect(mockRecordScan).not.toHaveBeenCalled();
  });

  it('tells the owner when a confirmed fix came back', async () => {
    mockRecordScan.mockResolvedValue(emptyResult({ regressed: [regressedFinding] }));

    await reconcileReportFindings(REPORT_ID);

    expect(mockNotify).toHaveBeenCalledWith('key-1', REPORT_ID, PAGE, [
      {
        id: regressedFinding.id,
        ruleId: regressedFinding.ruleId,
        metric: regressedFinding.metric,
        severity: regressedFinding.severity,
      },
    ]);
  });

  it('stays quiet when nothing regressed', async () => {
    await reconcileReportFindings(REPORT_ID);

    expect(mockNotify).not.toHaveBeenCalled();
  });
});
