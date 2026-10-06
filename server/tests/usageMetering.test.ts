import { describe, it, expect, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

// usageService imports db at module load; these tests only build SQL.
vi.mock('../db', () => ({
  db: { select: vi.fn(), execute: vi.fn(), update: vi.fn(), insert: vi.fn() },
}));

import { apiSitePageConditions, todayTombstoneConditions } from '../services/usageService';
import { deletedScanTombstoneFor } from '../services/scanTombstones';

const render = (cond: any) => new PgDialect().sqlToQuery(cond);
const start = new Date('2026-10-03T00:00:00Z');
const end = new Date('2026-11-03T00:00:00Z');

// Site analyses started through the API scanned pages for free: only
// POST /analyze was counted, although the API and the MCP tool both say each
// page uses a credit.
describe('apiSitePageConditions', () => {
  it('counts only runs an API key started, for this user, in this period', () => {
    const { sql, params } = render(apiSitePageConditions('user-1', start, end));
    expect(sql).toContain('"site_analyses"."user_id" = $1');
    expect(sql).toContain('"site_analyses"."api_key_id" is not null');
    expect(sql).toContain('"site_analyses"."created_at" >= $2');
    expect(sql).toContain('"site_analyses"."created_at" < $3');
    expect(params[0]).toBe('user-1');
  });
});

// Deleting a report lowered "scans used today", so a Free user could delete
// reports to scan past the daily cap. A deleted fresh scan from today leaves
// a tombstone the daily count still sees.
describe('deletedScanTombstoneFor', () => {
  const now = new Date('2026-10-06T18:00:00Z');

  it('keeps a fresh scan from today', () => {
    const t = deletedScanTombstoneFor(
      { userId: 'user-1', fromCache: false, createdAt: new Date('2026-10-06T09:00:00Z') },
      now,
    );
    expect(t).toEqual({ userId: 'user-1', scannedAt: new Date('2026-10-06T09:00:00Z') });
  });

  it('ignores a cached scan, which never counted', () => {
    expect(
      deletedScanTombstoneFor(
        { userId: 'user-1', fromCache: true, createdAt: new Date('2026-10-06T09:00:00Z') },
        now,
      ),
    ).toBeNull();
  });

  it('ignores a scan from an earlier day, which no longer counts', () => {
    expect(
      deletedScanTombstoneFor(
        { userId: 'user-1', fromCache: false, createdAt: new Date('2026-10-05T23:59:00Z') },
        now,
      ),
    ).toBeNull();
  });

  it('ignores an anonymous report, which is capped elsewhere', () => {
    expect(
      deletedScanTombstoneFor(
        { userId: null, fromCache: false, createdAt: new Date('2026-10-06T09:00:00Z') },
        now,
      ),
    ).toBeNull();
  });
});

describe('todayTombstoneConditions', () => {
  it("counts this user's tombstones for scans made in the window", () => {
    const { sql, params } = render(todayTombstoneConditions('user-1', start, end));
    expect(sql).toBe(
      '("deleted_scan_tombstones"."user_id" = $1 and "deleted_scan_tombstones"."scanned_at" >= $2 and "deleted_scan_tombstones"."scanned_at" < $3)',
    );
    expect(params[0]).toBe('user-1');
  });
});
