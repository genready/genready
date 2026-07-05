import { describe, it, expect, vi, beforeEach } from 'vitest';

// usageService imports db which requires DATABASE_URL at load time; mock it.
vi.mock('../db', () => {
  const mockDb = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
  };
  return { db: mockDb };
});

vi.mock('../services/domainService', () => ({
  findVerifiedDomainForUrl: vi.fn(),
}));

import { canScanUrl, canStartSiteAnalysis } from '../services/usageService';
import { findVerifiedDomainForUrl } from '../services/domainService';
import { db } from '../db';

describe('canScanUrl', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('attributes a scan to a verified domain when the URL falls under one', async () => {
    (findVerifiedDomainForUrl as any).mockResolvedValue({ id: 'd1' });
    const result = await canScanUrl({
      userId: 'u1',
      plan: 'pro',
      url: 'https://owned.com/page',
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe('within_registered_domain');
    expect(result.domainId).toBe('d1');
  });

  it('allows scans of URLs outside any verified domain (scans are unlimited)', async () => {
    (findVerifiedDomainForUrl as any).mockResolvedValue(null);
    const result = await canScanUrl({
      userId: 'u1',
      plan: 'free',
      url: 'https://other.com/page',
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe('no_registered_domain');
    expect(result.domainId).toBeUndefined();
  });
});

describe('canStartSiteAnalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('blocks when plan has 0 site analyses (free)', async () => {
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'free', domainId: 'd1' });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('plan_does_not_include_site_analysis');
  });

  it('allows on internal plan (null limit)', async () => {
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'internal', domainId: 'd1' });
    expect(result.allowed).toBe(true);
  });

  it('for pro (weekly), blocks if last scan was within 7 days', async () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([{ createdAt: threeDaysAgo }]),
          }),
        }),
      }),
    });
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'pro', domainId: 'd1' });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('weekly_cap_reached');
  });

  it('for pro (weekly), allows if last scan >7 days ago', async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 3600 * 1000);
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([{ createdAt: eightDaysAgo }]),
          }),
        }),
      }),
    });
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'pro', domainId: 'd1' });
    expect(result.allowed).toBe(true);
  });

  it('for agency (weekly), allows if no prior site analysis', async () => {
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
    });
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'agency', domainId: 'd1' });
    expect(result.allowed).toBe(true);
  });
});
