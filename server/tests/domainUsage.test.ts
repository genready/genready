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

  it('allows unlimited scans within a verified domain', async () => {
    (findVerifiedDomainForUrl as any).mockResolvedValue({ id: 'd1' });
    const result = await canScanUrl({
      userId: 'u1',
      plan: 'starter',
      url: 'https://owned.com/page',
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe('within_registered_domain');
    expect(result.domainId).toBe('d1');
  });

  it('allows one-off scan when under quota', async () => {
    (findVerifiedDomainForUrl as any).mockResolvedValue(null);
    // Mock db query to return count = 5
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 5 }]),
      }),
    });

    const result = await canScanUrl({
      userId: 'u1',
      plan: 'starter',
      url: 'https://other.com/page',
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe('one_off_allowed');
    expect(result.remainingOneOff).toBe(95); // starter cap 100 - 5
  });

  it('blocks one-off scan when quota exhausted', async () => {
    (findVerifiedDomainForUrl as any).mockResolvedValue(null);
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 100 }]),
      }),
    });

    const result = await canScanUrl({
      userId: 'u1',
      plan: 'starter',
      url: 'https://other.com/page',
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('one_off_exhausted');
  });

  it('allows one-off scan on unlimited plans (null cap)', async () => {
    (findVerifiedDomainForUrl as any).mockResolvedValue(null);
    const result = await canScanUrl({
      userId: 'u1',
      plan: 'internal',
      url: 'https://other.com/page',
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe('one_off_allowed');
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

  it('blocks second site analysis in month for starter', async () => {
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 1 }]),
      }),
    });
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'starter', domainId: 'd1' });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('monthly_cap_reached');
  });

  it('allows first site analysis in month for starter', async () => {
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: 0 }]),
      }),
    });
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'starter', domainId: 'd1' });
    expect(result.allowed).toBe(true);
  });

  it('for business, blocks if last scan was within 7 days', async () => {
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
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'business', domainId: 'd1' });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('weekly_cap_reached');
  });

  it('for business, allows if last scan >7 days ago', async () => {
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
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'business', domainId: 'd1' });
    expect(result.allowed).toBe(true);
  });

  it('for business, allows if no prior site analysis', async () => {
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
    });
    const result = await canStartSiteAnalysis({ userId: 'u1', plan: 'business', domainId: 'd1' });
    expect(result.allowed).toBe(true);
  });
});
