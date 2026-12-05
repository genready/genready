import { describe, it, expect, vi } from 'vitest';

// Credits count single-page scans only. A site analysis an API key started
// uses the weekly limit, the same as a dashboard run (Phase 1a, 2026-12-05).
// Each db.select returns the next row set: the POST /analyze count first,
// then (before this change) the pages of API-started site analyses.
const h = vi.hoisted(() => {
  const results: unknown[][] = [[{ count: 3 }], [{ pages: 300 }]];
  let call = 0;
  const select = vi.fn(() => ({
    from: () => ({ where: () => Promise.resolve(results[call++] ?? []) }),
  }));
  return { select };
});

vi.mock('../db', () => ({ db: { select: h.select } }));
vi.mock('../storage', () => ({ storage: { getUser: vi.fn().mockResolvedValue(undefined) } }));

import { getMonthlyApiCreditUsage } from '../services/usageService';

describe('API credits used', () => {
  it('counts the POST /analyze calls and not the pages of site analyses', async () => {
    const usage = await getMonthlyApiCreditUsage('pro', 'user-1');
    expect(usage.used).toBe(3);
    expect(usage.limit).toBe(2000);
  });
});
