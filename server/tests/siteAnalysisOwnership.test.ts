import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const { rows, where, innerJoin } = vi.hoisted(() => {
  const rows = vi.fn();
  const where = vi.fn(() => rows());
  const innerJoin = vi.fn(() => ({ where }));
  return { rows, where, innerJoin };
});

vi.mock('../db', () => ({
  db: { select: vi.fn(() => ({ from: vi.fn(() => ({ innerJoin })) })) },
}));

import { getOwnedSiteAnalysis } from '../services/domainService';

const render = (call: unknown[] | undefined) => new PgDialect().sqlToQuery(call?.[0] as SQL).sql;

describe('getOwnedSiteAnalysis', () => {
  beforeEach(() => vi.clearAllMocks());

  // Deleting a site archives the domain row, not its runs. Without the join,
  // a deleted site's runs, issues, fix plan and PDF stayed reachable by run id.
  it("only finds the caller's runs on sites that still exist", async () => {
    rows.mockReturnValueOnce([]);

    expect(await getOwnedSiteAnalysis('sa1', 'user-a')).toBeNull();
    expect(render(innerJoin.mock.calls[0]?.slice(1))).toContain(
      '"domains"."id" = "site_analyses"."domain_id"',
    );
    const filter = render(where.mock.calls[0]);
    expect(filter).toContain('"site_analyses"."id" = $1');
    expect(filter).toContain('"site_analyses"."user_id" = $2');
    expect(filter).toContain('"domains"."archived_at" is null');
  });

  it('returns the run when it matches', async () => {
    rows.mockReturnValueOnce([{ run: { id: 'sa1', userId: 'user-a' } }]);

    expect(await getOwnedSiteAnalysis('sa1', 'user-a')).toEqual({ id: 'sa1', userId: 'user-a' });
  });
});
