import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Hoisted mock functions ─────────────────────────────────────────────────────

const {
  mockPoolConnect,
  mockQuery,
  mockRelease,
  mockDbUpdate,
  mockCreateAnalysisReport,
  mockGetUser,
  mockGetAnalysisReport,
  mockRunAnalysisJobAndWait,
  mockSendEmail,
  mockSendFailedEmail,
  mockComputeNextRunAt,
  mockSlotIds,
  mockPausedHosts,
} = vi.hoisted(() => {
  const mockQuery = vi.fn();
  const mockRelease = vi.fn();
  const mockClient = { query: mockQuery, release: mockRelease };
  const mockPoolConnect = vi.fn().mockResolvedValue(mockClient);
  const mockDbUpdate = vi.fn();

  return {
    mockPoolConnect,
    mockQuery,
    mockRelease,
    mockClient,
    mockDbUpdate,
    mockCreateAnalysisReport: vi.fn(),
    mockGetUser: vi.fn(),
    mockGetAnalysisReport: vi.fn(),
    mockRunAnalysisJobAndWait: vi.fn(),
    mockSendEmail: vi.fn(),
    mockSendFailedEmail: vi.fn(),
    mockComputeNextRunAt: vi.fn().mockReturnValue(new Date('2026-07-06T00:00:00Z')),
    // Ids of the user's schedules inside the plan's slot count, oldest first.
    mockSlotIds: vi.fn(() => ['scan-uuid-1']),
    // Hostnames of the paused sites of the user.
    mockPausedHosts: vi.fn((): string[] => []),
  };
});

// ── Mocks ──────────────────────────────────────────────────────────────────────

vi.mock('../db', () => ({
  pool: { connect: mockPoolConnect },
  db: {
    update: mockDbUpdate,
    select: () => ({
      from: () => ({
        where: () =>
          Object.assign(
            Promise.resolve(mockPausedHosts().map((hostname: string) => ({ hostname }))),
            {
              orderBy: () => ({
                limit: async (n: number) =>
                  mockSlotIds()
                    .slice(0, n)
                    .map((id: string) => ({ id })),
              }),
            },
          ),
      }),
    }),
  },
}));

vi.mock('../storage', () => ({
  storage: {
    createAnalysisReport: mockCreateAnalysisReport,
    getUser: mockGetUser,
    getAnalysisReport: mockGetAnalysisReport,
  },
}));

vi.mock('../workers/analysisWorker', () => ({
  runAnalysisJobAndWait: mockRunAnalysisJobAndWait,
}));

vi.mock('../services/emailNotifications', () => ({
  sendScheduledScanCompletedEmail: mockSendEmail,
  sendScheduledScanFailedEmail: mockSendFailedEmail,
}));

vi.mock('../services/scheduledScanUtils', () => ({
  computeNextRunAt: mockComputeNextRunAt,
}));

// ── Imports (after mocks) ──────────────────────────────────────────────────────

import { processScheduledScans, runWithGuard } from '../jobs/scheduledScans';
import { PLANS } from '@shared/plans';

// ── Fixtures ───────────────────────────────────────────────────────────────────

const dueRow = {
  id: 'scan-uuid-1',
  user_id: 'user-1',
  url: 'https://example.com',
  cadence: 'weekly',
  email_notify: true,
  next_run_at: new Date('2026-06-29T00:00:00Z'),
  claimed_next_run_at: new Date('2026-07-06T00:00:00Z'),
};

// ── Helpers ────────────────────────────────────────────────────────────────────

/** Set up the standard pool query sequence for a run with zero due rows. */
function setupEmptyRun() {
  mockQuery
    .mockResolvedValueOnce({}) // BEGIN
    .mockResolvedValueOnce({ rows: [] }) // SELECT (no due rows)
    .mockResolvedValueOnce({}); // COMMIT
}

/** Set up the standard pool query sequence for a run with one due row. */
function setupRunWithRow(row = dueRow) {
  mockQuery
    .mockResolvedValueOnce({}) // BEGIN
    .mockResolvedValueOnce({ rows: [row] }) // SELECT FOR UPDATE SKIP LOCKED
    .mockResolvedValueOnce({}) // claim UPDATE (next_run_at)
    .mockResolvedValueOnce({}); // COMMIT
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('processScheduledScans', () => {
  let mockDbUpdateChain: { set: ReturnType<typeof vi.fn>; where: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();

    // Re-apply the pool connect mock after clearAllMocks resets it
    mockPoolConnect.mockResolvedValue({ query: mockQuery, release: mockRelease });

    // Fresh drizzle update chain per test
    mockDbUpdateChain = {
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    };
    mockDbUpdate.mockReturnValue(mockDbUpdateChain);

    // Default happy-path storage mocks
    mockCreateAnalysisReport.mockResolvedValue({ id: 'report-uuid-1' });
    mockRunAnalysisJobAndWait.mockResolvedValue(undefined);
    mockGetUser.mockResolvedValue({ email: 'user@example.com', plan: 'pro', role: 'user' });
    mockGetAnalysisReport.mockResolvedValue({
      status: 'complete',
      finalScores: { overall: 82 },
    });
    mockSendEmail.mockResolvedValue(undefined);
    mockComputeNextRunAt.mockReturnValue(new Date('2026-07-06T00:00:00Z'));
    mockSlotIds.mockReturnValue(['scan-uuid-1']);
    mockPausedHosts.mockReturnValue([]);
  });

  // 3c: a paused site does no paid work. The schedule keeps its row, so the
  // scan runs again once the site is active.
  it('skips a schedule whose site is paused', async () => {
    mockPausedHosts.mockReturnValue(['example.com']);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    setupRunWithRow({ ...dueRow, url: 'https://www.Example.com/pricing' });

    await processScheduledScans();

    expect(mockCreateAnalysisReport).not.toHaveBeenCalled();
    expect(mockRunAnalysisJobAndWait).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('[scheduled-scans] Skipped scan-uuid-1: site paused');
    log.mockRestore();
  });

  it('runs a schedule whose host is not a paused site', async () => {
    mockPausedHosts.mockReturnValue(['other.com']);
    setupRunWithRow();

    await processScheduledScans();

    expect(mockCreateAnalysisReport).toHaveBeenCalled();
  });

  // The plan was checked only when the schedule was created, so a customer
  // who cancelled kept every scheduled scan. Skip, do not delete: the
  // schedule runs again once the customer upgrades.
  it('skips a scan when the plan no longer includes recurring monitoring', async () => {
    mockGetUser.mockResolvedValue({ email: 'user@example.com', plan: 'free', role: 'user' });
    setupRunWithRow();

    await processScheduledScans();

    expect(mockCreateAnalysisReport).not.toHaveBeenCalled();
    expect(mockRunAnalysisJobAndWait).not.toHaveBeenCalled();
  });

  // Security audit run-3 (low): a downgrade kept every schedule running, so
  // a Pro account that had Agency schedules ran all of them.
  it('skips a schedule beyond the plan slot count, oldest schedules first', async () => {
    mockSlotIds.mockReturnValue([
      ...Array.from({ length: PLANS.pro.scheduledScans }, (_, i) => `older-${i}`),
      'scan-uuid-1',
    ]);
    setupRunWithRow();

    await processScheduledScans();

    expect(mockCreateAnalysisReport).not.toHaveBeenCalled();
  });

  it('skips a scan whose user no longer exists', async () => {
    mockGetUser.mockResolvedValue(undefined);
    setupRunWithRow();

    await processScheduledScans();

    expect(mockCreateAnalysisReport).not.toHaveBeenCalled();
  });

  it('runs the scan for an admin, whatever the stored plan', async () => {
    mockGetUser.mockResolvedValue({ email: 'a@example.com', plan: 'free', role: 'admin' });
    setupRunWithRow();

    await processScheduledScans();

    expect(mockCreateAnalysisReport).toHaveBeenCalled();
  });

  it('does NOT call createAnalysisReport when SELECT returns 0 rows', async () => {
    setupEmptyRun();

    await processScheduledScans();

    expect(mockCreateAnalysisReport).not.toHaveBeenCalled();
    expect(mockRunAnalysisJobAndWait).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('calls createAnalysisReport and runAnalysisJobAndWait when SELECT returns 1 row', async () => {
    setupRunWithRow();

    await processScheduledScans();

    expect(mockCreateAnalysisReport).toHaveBeenCalledWith({
      userId: dueRow.user_id,
      url: dueRow.url,
    });
    expect(mockRunAnalysisJobAndWait).toHaveBeenCalledWith('report-uuid-1', {
      skipScreenshot: true,
      regressionEmail: true,
    });
  });

  it('runs claim UPDATE before COMMIT in the transaction', async () => {
    setupRunWithRow();

    await processScheduledScans();

    const calls = mockQuery.mock.calls.map((c) => c[0] as string);
    const commitIdx = calls.findIndex((q) => q === 'COMMIT');
    const updateIdx = calls.findIndex(
      (q) => typeof q === 'string' && q.includes('UPDATE scheduled_scans'),
    );

    expect(updateIdx).toBeGreaterThanOrEqual(0);
    expect(updateIdx).toBeLessThan(commitIdx);
  });

  it('calls db.update with lastRunAt and lastReportId on success', async () => {
    setupRunWithRow();

    await processScheduledScans();

    expect(mockDbUpdateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({
        lastRunAt: expect.any(Date),
        lastReportId: 'report-uuid-1',
        updatedAt: expect.any(Date),
      }),
    );
  });

  it('calls sendScheduledScanCompletedEmail with correct args when emailNotify=true', async () => {
    const rowWithEmail = { ...dueRow, email_notify: true };
    setupRunWithRow(rowWithEmail);

    await processScheduledScans();

    expect(mockSendEmail).toHaveBeenCalledWith({
      to: 'user@example.com',
      url: dueRow.url,
      overall: 82,
      reportId: 'report-uuid-1',
      scheduledScanId: dueRow.id,
    });
    expect(mockSendFailedEmail).not.toHaveBeenCalled();
  });

  it('sends the reason, and no "complete" email, when the scan failed', async () => {
    const errorMessage = 'example.com refused our crawler.\n\n**What you can try:**\n• Something';
    mockGetAnalysisReport.mockResolvedValue({ status: 'failed', errorMessage, finalScores: null });
    setupRunWithRow();

    await processScheduledScans();

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockSendFailedEmail).toHaveBeenCalledWith({
      to: 'user@example.com',
      url: dueRow.url,
      reason: 'example.com refused our crawler.',
      reportId: 'report-uuid-1',
    });
  });

  it.each([
    ['was cancelled', { status: 'cancelled' }],
    ['is deleted', undefined],
  ])('sends no email when the report %s', async (_, report) => {
    mockGetAnalysisReport.mockResolvedValue(report);
    setupRunWithRow();

    await processScheduledScans();

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockSendFailedEmail).not.toHaveBeenCalled();
  });

  it('sends no email about a failed scan when emailNotify=false', async () => {
    mockGetAnalysisReport.mockResolvedValue({ status: 'failed', errorMessage: 'No.' });
    setupRunWithRow({ ...dueRow, email_notify: false });

    await processScheduledScans();

    expect(mockSendFailedEmail).not.toHaveBeenCalled();
  });

  it('does NOT call sendScheduledScanCompletedEmail when emailNotify=false', async () => {
    const rowNoEmail = { ...dueRow, email_notify: false };
    setupRunWithRow(rowNoEmail);

    await processScheduledScans();

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('still calls db.update with lastRunAt (no lastReportId) when runAnalysisJobAndWait throws', async () => {
    setupRunWithRow();
    mockRunAnalysisJobAndWait.mockRejectedValue(new Error('Analysis failed'));

    await processScheduledScans();

    expect(mockDbUpdateChain.set).toHaveBeenCalledWith(
      expect.objectContaining({ lastRunAt: expect.any(Date), updatedAt: expect.any(Date) }),
    );
    expect(mockDbUpdateChain.set).toHaveBeenCalledWith(
      expect.not.objectContaining({ lastReportId: expect.anything() }),
    );
  });

  it('does NOT call sendScheduledScanCompletedEmail when runAnalysisJobAndWait throws', async () => {
    setupRunWithRow();
    mockRunAnalysisJobAndWait.mockRejectedValue(new Error('Analysis failed'));

    await processScheduledScans();

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('calls ROLLBACK and returns without processing when SELECT query throws', async () => {
    mockQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockRejectedValueOnce(new Error('DB error')) // SELECT throws
      .mockResolvedValueOnce({}); // ROLLBACK (called in catch block)

    await processScheduledScans();

    const calls = mockQuery.mock.calls.map((c) => c[0] as string);
    expect(calls).toContain('ROLLBACK');
    expect(mockCreateAnalysisReport).not.toHaveBeenCalled();
  });

  it('releases the pool client even when SELECT query throws', async () => {
    mockQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockRejectedValueOnce(new Error('DB error')) // SELECT throws
      .mockResolvedValueOnce({}); // ROLLBACK (called in catch block)

    await processScheduledScans();

    expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});

describe('runWithGuard', () => {
  let mockDbUpdateChain: { set: ReturnType<typeof vi.fn>; where: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();

    mockPoolConnect.mockResolvedValue({ query: mockQuery, release: mockRelease });

    mockDbUpdateChain = {
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    };
    mockDbUpdate.mockReturnValue(mockDbUpdateChain);

    mockCreateAnalysisReport.mockResolvedValue({ id: 'report-uuid-1' });
    mockRunAnalysisJobAndWait.mockResolvedValue(undefined);
    mockGetUser.mockResolvedValue({ email: 'user@example.com', plan: 'pro', role: 'user' });
    mockGetAnalysisReport.mockResolvedValue({
      status: 'complete',
      finalScores: { overall: 82 },
    });
    mockSendEmail.mockResolvedValue(undefined);
    mockComputeNextRunAt.mockReturnValue(new Date('2026-07-06T00:00:00Z'));
  });

  it('skips pool.connect entirely when a run is already in progress', async () => {
    // Make the analysis phase block so the first run stays in-flight
    let resolveAnalysis!: () => void;
    mockRunAnalysisJobAndWait.mockReturnValue(
      new Promise<void>((r) => {
        resolveAnalysis = r;
      }),
    );

    // Standard query sequence for the first run
    mockQuery
      .mockResolvedValueOnce({}) // BEGIN
      .mockResolvedValueOnce({ rows: [dueRow] }) // SELECT
      .mockResolvedValueOnce({}) // claim UPDATE
      .mockResolvedValueOnce({}); // COMMIT

    // Start first run without awaiting — runWithGuard sets isRunning=true synchronously
    // before the first await, so pool.connect is called immediately (synchronously in
    // processScheduledScans before the first `await`).
    const firstRun = runWithGuard();

    // isRunning is now true; second call should skip immediately
    await runWithGuard();

    // pool.connect was invoked exactly once (first run only)
    expect(mockPoolConnect).toHaveBeenCalledTimes(1);

    // Clean up: let the first run complete
    resolveAnalysis();
    await firstRun;
  });
});
