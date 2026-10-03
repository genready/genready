import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock db before importing the service (db.ts throws without DATABASE_URL)
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../services/unlockService', () => ({ isUnlockedForUser: vi.fn() }));

import { getEntitlements } from '@shared/plans';
import { isUnlockedForUser } from '../services/unlockService';
import { combineEntitlements, resolveViewerEntitlements } from '../services/entitlementService';

const mockedIsUnlocked = vi.mocked(isUnlockedForUser);

describe('combineEntitlements', () => {
  it('free + no unlock → empty', () => {
    expect(combineEntitlements('free', false).size).toBe(0);
  });
  it('free + unlock → the fix checklist only, never fix files', () => {
    const e = combineEntitlements('free', true);
    expect(e.has('report.fixChecklist')).toBe(true);
    expect(e.has('report.fixArtifacts')).toBe(false);
    expect(e.has('report.recommendations')).toBe(false);
    expect(e.has('report.pdfExport')).toBe(false);
    expect(e.has('api.fullResponse')).toBe(false);
    expect(e.size).toBe(1);
  });
  it('pro + unlock is same as pro (grant adds nothing)', () => {
    expect(combineEntitlements('pro', true)).toEqual(combineEntitlements('pro', false));
  });
});

describe('resolveViewerEntitlements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('userId + reportUrl + unlock → free plan gets the checklist grant, not fix files', async () => {
    mockedIsUnlocked.mockResolvedValue(true);
    const result = await resolveViewerEntitlements({
      plan: 'free',
      userId: 'user-1',
      reportUrl: 'https://example.com/page',
    });
    expect(result.has('report.fixChecklist')).toBe(true);
    expect(result.has('report.fixArtifacts')).toBe(false);
    expect(result.has('report.recommendations')).toBe(false);
    expect(mockedIsUnlocked).toHaveBeenCalledWith('user-1', 'https://example.com/page');
  });

  it('userId without reportUrl → unlock check skipped, free plan is empty', async () => {
    const result = await resolveViewerEntitlements({ plan: 'free', userId: 'user-1' });
    expect(mockedIsUnlocked).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });

  it('reportUrl without userId → unlock check skipped, free plan is empty', async () => {
    const result = await resolveViewerEntitlements({
      plan: 'free',
      reportUrl: 'https://example.com/page',
    });
    expect(mockedIsUnlocked).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
  });

  it('pro plan → result equals plan entitlements regardless of unlock', async () => {
    mockedIsUnlocked.mockResolvedValue(true);
    const result = await resolveViewerEntitlements({
      plan: 'pro',
      userId: 'user-1',
      reportUrl: 'https://example.com/page',
    });
    expect(result).toEqual(getEntitlements('pro'));
  });
});
