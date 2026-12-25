import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// An agent's site analysis uses the weekly limit, the same as a dashboard
// run, and no credits (Phase 1a, decided 2026-12-05). A run started with no
// credits left must still scan up to the plan cap.

const h = vi.hoisted(() => {
  const row = {
    id: 'run-1',
    userId: 'user-1',
    status: 'awaiting_curation',
    autoCuration: { mode: 'auto' },
    sections: [],
    discoveredUrls: [{ url: 'https://example.com/', pageType: 'homepage' }],
  };
  const updates: unknown[] = [];
  const db = {
    select: vi.fn(() => ({ from: () => ({ where: () => Promise.resolve([row]) }) })),
    update: vi.fn(() => ({
      set: (v: unknown) => {
        updates.push(v);
        return { where: () => Promise.resolve() };
      },
    })),
  };
  return {
    db,
    updates,
    submitCuration: vi.fn().mockResolvedValue(undefined),
    getMonthlyApiCreditUsage: vi.fn(),
    startSiteAnalysis: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../db', () => ({ db: h.db, pool: {} }));
vi.mock('../storage', () => ({
  storage: { getUser: vi.fn().mockResolvedValue({ id: 'user-1', plan: 'pro' }) },
}));
vi.mock('../services/usageService', () => ({
  getMonthlyApiCreditUsage: h.getMonthlyApiCreditUsage,
}));
vi.mock('../services/siteAnalysisService', () => ({
  submitCuration: h.submitCuration,
  submitSectionCuration: vi.fn(),
}));
vi.mock('../workers/siteAnalysisWorker', () => ({ startSiteAnalysis: h.startSiteAnalysis }));

import { applyAutoCuration } from '../services/siteAnalysis/applyAutoCuration';

describe('applyAutoCuration and credits', () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    h.updates.length = 0;
    vi.clearAllMocks();
    h.getMonthlyApiCreditUsage.mockResolvedValue({
      used: 2000,
      limit: 2000,
      remaining: 0,
      isUnlimited: false,
    });
  });

  it('starts the run when no credits are left', async () => {
    await applyAutoCuration('run-1');

    expect(h.updates).not.toContainEqual(expect.objectContaining({ status: 'failed' }));
    expect(h.submitCuration).toHaveBeenCalledWith(
      'run-1',
      'user-1',
      ['https://example.com/'],
      1000,
    );
    expect(h.startSiteAnalysis).toHaveBeenCalledWith('run-1');
  });

  it('uses the page cap of the selfhost plan in a self-hosted copy', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    await applyAutoCuration('run-1');
    expect(h.submitCuration).toHaveBeenCalledWith(
      'run-1',
      'user-1',
      ['https://example.com/'],
      5000,
    );
  });
});
