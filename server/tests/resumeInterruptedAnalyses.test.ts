import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Hoisted mock functions ─────────────────────────────────────────────────

const { mockSelect, mockUpdate, mockResumeSiteAnalysis } = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockUpdate: vi.fn(),
  mockResumeSiteAnalysis: vi.fn(),
}));

vi.mock('../db', () => ({
  db: {
    select: mockSelect,
    update: mockUpdate,
  },
}));

vi.mock('../workers/siteAnalysisWorker', () => ({
  resumeSiteAnalysis: mockResumeSiteAnalysis,
}));

import {
  resumeInterruptedAnalyses,
  startResumeInterruptedAnalyses,
  STALE_ANALYZING_CUTOFF_MS,
  MAX_RESUME_PER_STARTUP,
  INTERRUPTED_ANALYZING_MESSAGE,
  INTERRUPTED_DISCOVERY_MESSAGE,
} from '../jobs/resumeInterruptedAnalyses';

// ── Fixture helpers ──────────────────────────────────────────────────────────

interface Row {
  id: string;
  status: string;
  startedAt: Date | null;
  createdAt: Date;
}

function row(id: string, status: string, ageMs: number, opts: { noStartedAt?: boolean } = {}): Row {
  const ts = new Date(Date.now() - ageMs);
  return {
    id,
    status,
    startedAt: opts.noStartedAt ? null : ts,
    createdAt: ts,
  };
}

/** Wires the stateful select()/update() chain the job's queries drive. */
function makeDb(rows: Row[]) {
  const setPayloads: Array<{ status: string; errorMessage?: string }> = [];

  const db = {
    select: mockSelect.mockImplementation(() => ({
      from: () => ({
        where: () =>
          Promise.resolve(
            rows.filter((r) => r.status === 'analyzing' || r.status === 'discovering'),
          ),
      }),
    })),
    update: mockUpdate.mockImplementation(() => ({
      set: (payload: { status: string; errorMessage?: string }) => {
        setPayloads.push(payload);
        return { where: () => Promise.resolve() };
      },
    })),
  };

  return { db, setPayloads };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('resumeInterruptedAnalyses', () => {
  it('resumes an analyzing run started recently', async () => {
    const rows = [row('recent-1', 'analyzing', 5 * 60 * 1000)]; // 5 minutes ago
    makeDb(rows);

    const summary = await resumeInterruptedAnalyses();

    expect(mockResumeSiteAnalysis).toHaveBeenCalledWith('recent-1');
    expect(summary).toEqual({ resumed: 1, markedFailed: 0, deferred: 0 });
  });

  it('marks an analyzing run older than the cutoff failed instead of resuming it', async () => {
    const rows = [row('stale-1', 'analyzing', STALE_ANALYZING_CUTOFF_MS + 60 * 60 * 1000)]; // 1h past cutoff
    const { setPayloads } = makeDb(rows);

    const summary = await resumeInterruptedAnalyses();

    expect(mockResumeSiteAnalysis).not.toHaveBeenCalled();
    expect(summary).toEqual({ resumed: 0, markedFailed: 1, deferred: 0 });
    expect(setPayloads).toEqual([
      { status: 'failed', errorMessage: INTERRUPTED_ANALYZING_MESSAGE },
    ]);
  });

  it('marks a discovering run failed with its own message, never resumes it', async () => {
    const rows = [row('disc-1', 'discovering', 60 * 1000)]; // only 1 minute old
    const { setPayloads } = makeDb(rows);

    const summary = await resumeInterruptedAnalyses();

    expect(mockResumeSiteAnalysis).not.toHaveBeenCalled();
    expect(summary).toEqual({ resumed: 0, markedFailed: 1, deferred: 0 });
    expect(setPayloads).toEqual([
      { status: 'failed', errorMessage: INTERRUPTED_DISCOVERY_MESSAGE },
    ]);
  });

  it.each(['paused', 'complete', 'failed', 'awaiting_curation', 'queued'])(
    'leaves %s runs untouched',
    async (status) => {
      const rows = [row('untouched-1', status, 5 * 60 * 1000)];
      makeDb(rows);

      const summary = await resumeInterruptedAnalyses();

      expect(mockResumeSiteAnalysis).not.toHaveBeenCalled();
      expect(mockUpdate).not.toHaveBeenCalled();
      expect(summary).toEqual({ resumed: 0, markedFailed: 0, deferred: 0 });
    },
  );

  it('caps how many resume at once, most-recent first, deferring the rest', async () => {
    // 5 recent analyzing runs, cap is smaller than that.
    const rows = [
      row('oldest', 'analyzing', 4 * 60 * 1000),
      row('older', 'analyzing', 3 * 60 * 1000),
      row('mid', 'analyzing', 2 * 60 * 1000),
      row('newer', 'analyzing', 1 * 60 * 1000),
      row('newest', 'analyzing', 30 * 1000),
    ];
    makeDb(rows);
    expect(rows.length).toBeGreaterThan(MAX_RESUME_PER_STARTUP);

    const summary = await resumeInterruptedAnalyses();

    expect(mockResumeSiteAnalysis).toHaveBeenCalledTimes(MAX_RESUME_PER_STARTUP);
    const resumedIds = mockResumeSiteAnalysis.mock.calls.map((c) => c[0]);
    // Most-recent-first: newest, newer, mid should win a cap of 3.
    expect(resumedIds).toEqual(['newest', 'newer', 'mid']);
    expect(summary).toEqual({
      resumed: MAX_RESUME_PER_STARTUP,
      markedFailed: 0,
      deferred: rows.length - MAX_RESUME_PER_STARTUP,
    });
  });

  it('falls back to createdAt when startedAt is null', async () => {
    const rows = [row('no-started-at', 'analyzing', 5 * 60 * 1000, { noStartedAt: true })];
    makeDb(rows);

    const summary = await resumeInterruptedAnalyses();

    expect(mockResumeSiteAnalysis).toHaveBeenCalledWith('no-started-at');
    expect(summary.resumed).toBe(1);
  });
});

describe('startResumeInterruptedAnalyses', () => {
  it('does not let a thrown/rejected error escape and block startup', async () => {
    mockSelect.mockImplementation(() => ({
      from: () => ({
        where: () => Promise.reject(new Error('db unavailable')),
      }),
    }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => startResumeInterruptedAnalyses()).not.toThrow();

    // let the fire-and-forget promise settle
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
