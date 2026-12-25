import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockGetAnalysisReport,
  mockTransform,
  mockRecordScan,
  mockResolveOwnerKey,
  mockNotify,
  mockRecipient,
  mockSendEmail,
  mockWarn,
} = vi.hoisted(() => ({
  mockGetAnalysisReport: vi.fn(),
  mockTransform: vi.fn(),
  mockRecordScan: vi.fn(),
  mockResolveOwnerKey: vi.fn(),
  mockNotify: vi.fn(),
  mockRecipient: vi.fn(),
  mockSendEmail: vi.fn(),
  mockWarn: vi.fn(),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetAnalysisReport } }));
vi.mock('../utils/apiResponseTransformer', () => ({ transformReportForApi: mockTransform }));
vi.mock('../services/findings/store', () => ({
  recordScan: mockRecordScan,
  resolveOwnerKey: mockResolveOwnerKey,
}));
vi.mock('../services/webhookService', () => ({ notifyFindingsRegressed: mockNotify }));
vi.mock('../services/regressionAlerts', () => ({ regressionEmailRecipient: mockRecipient }));
vi.mock('../services/regressionEmail', () => ({ sendRegressionEmail: mockSendEmail }));
vi.mock('../utils/logger', () => ({ workerLogger: { warn: mockWarn } }));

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
    mockRecipient.mockResolvedValue({ to: 'owner@example.com' });
    mockSendEmail.mockResolvedValue(undefined);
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

  it('names the rule it could not check, so its finding stays open', async () => {
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: PAGE,
      finalScores: { apiScope: 'full' },
      deterministicData: {
        crawlability_analysis: { robotsAnalysis: { status: 'Warn', blockedGenerativeAgents: [] } },
      },
    });

    await reconcileReportFindings(REPORT_ID);

    expect(mockRecordScan).toHaveBeenCalledWith(
      expect.objectContaining({ uncheckedRules: new Set(['crawl.robots.ai_blocked']) }),
    );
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

  it('returns the reconcile result, and null when it skipped the scan', async () => {
    const result = emptyResult({ regressed: [regressedFinding] });
    mockRecordScan.mockResolvedValue(result);

    await expect(reconcileReportFindings(REPORT_ID)).resolves.toBe(result);

    mockGetAnalysisReport.mockResolvedValue({ id: REPORT_ID, url: PAGE, userId: null });
    await expect(reconcileReportFindings(REPORT_ID)).resolves.toBeNull();
  });

  describe('regression email', () => {
    it('emails the owner when a scheduled scan finds an alertable regression', async () => {
      mockRecordScan.mockResolvedValue(
        emptyResult({ regressed: [regressedFinding], alertable: [regressedFinding] }),
      );

      await reconcileReportFindings(REPORT_ID, { regressionEmail: true });

      expect(mockRecipient).toHaveBeenCalledWith('user-1');
      expect(mockSendEmail).toHaveBeenCalledTimes(1);
      const [to, input] = mockSendEmail.mock.calls[0];
      expect(to).toBe('owner@example.com');
      expect(input).toMatchObject({
        userId: 'user-1',
        host: 'example.com',
        target: PAGE,
        items: [{ ruleId: regressedFinding.ruleId, severity: regressedFinding.severity }],
        link: { kind: 'report', reportId: REPORT_ID },
      });
      expect(input.scannedAt).toBeInstanceOf(Date);
    });

    it('sends nothing without the option, so a hand-started scan never emails', async () => {
      mockRecordScan.mockResolvedValue(
        emptyResult({ regressed: [regressedFinding], alertable: [regressedFinding] }),
      );

      await reconcileReportFindings(REPORT_ID);

      expect(mockSendEmail).not.toHaveBeenCalled();
      expect(mockRecipient).not.toHaveBeenCalled();
    });

    it('sends nothing when no regression is alertable, but the webhook still fires', async () => {
      mockRecordScan.mockResolvedValue(emptyResult({ regressed: [regressedFinding] }));

      await reconcileReportFindings(REPORT_ID, { regressionEmail: true });

      expect(mockSendEmail).not.toHaveBeenCalled();
      expect(mockNotify).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when the owner gets no regression emails', async () => {
      mockRecordScan.mockResolvedValue(
        emptyResult({ regressed: [regressedFinding], alertable: [regressedFinding] }),
      );
      mockRecipient.mockResolvedValue(null);

      await reconcileReportFindings(REPORT_ID, { regressionEmail: true });

      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it('does not reject when the email send fails', async () => {
      const result = emptyResult({ regressed: [regressedFinding], alertable: [regressedFinding] });
      mockRecordScan.mockResolvedValue(result);
      mockSendEmail.mockRejectedValue(new Error('smtp down'));

      await expect(reconcileReportFindings(REPORT_ID, { regressionEmail: true })).resolves.toBe(
        result,
      );
      expect(mockWarn).toHaveBeenCalledTimes(1);
    });

    it('does not reject when the recipient lookup fails', async () => {
      const result = emptyResult({ regressed: [regressedFinding], alertable: [regressedFinding] });
      mockRecordScan.mockResolvedValue(result);
      mockRecipient.mockRejectedValue(new Error('db down'));

      await expect(reconcileReportFindings(REPORT_ID, { regressionEmail: true })).resolves.toBe(
        result,
      );
      expect(mockSendEmail).not.toHaveBeenCalled();
      expect(mockWarn).toHaveBeenCalledTimes(1);
    });
  });
});
