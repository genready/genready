import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const { rows, where } = vi.hoisted(() => {
  const rows = vi.fn();
  const where = vi.fn((_condition?: unknown) => rows());
  return { rows, where };
});

vi.mock('../db', () => ({
  db: { select: vi.fn(() => ({ from: vi.fn(() => ({ where })) })) },
}));

import { getDomain } from '../services/domainService';

const whereSql = () => new PgDialect().sqlToQuery(where.mock.calls[0]?.[0] as SQL).sql;

describe('getDomain', () => {
  beforeEach(() => vi.clearAllMocks());

  // A deleted site is archived, not removed. Every route resolves a domain
  // through getDomain, so leaving archived rows visible here kept a deleted
  // site reachable by URL, verifiable, and analysable.
  it('only returns domains that have not been deleted', async () => {
    rows.mockReturnValueOnce([]);

    expect(await getDomain('d1')).toBeNull();
    expect(whereSql()).toContain('"domains"."archived_at" is null');
    expect(whereSql()).toContain('"domains"."id" = $1');
  });

  it('returns a live domain', async () => {
    rows.mockReturnValueOnce([{ id: 'd1', hostname: 'example.com' }]);

    expect(await getDomain('d1')).toEqual({ id: 'd1', hostname: 'example.com' });
  });
});
