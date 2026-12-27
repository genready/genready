import { describe, it, expect, vi, beforeEach } from 'vitest';

const { selectRows, updateRows, updateWhere, mockUpdate } = vi.hoisted(() => {
  const selectRows = vi.fn();
  const updateRows = vi.fn();
  const updateWhere = vi.fn((_condition?: unknown) => ({ returning: updateRows }));
  const mockUpdate = vi.fn(() => ({ set: vi.fn(() => ({ where: updateWhere })) }));
  return { selectRows, updateRows, updateWhere, mockUpdate };
});

vi.mock('../db', () => ({
  db: {
    select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: selectRows })) })) })),
    update: mockUpdate,
  },
}));

import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { cancelReport } from '../services/reportCancel';
import { scanStopSignal, withScanStop } from '../utils/scanStop';

const OWNER = { id: 'user-a', role: 'user' };
const OTHER = { id: 'user-b', role: 'user' };

/** The update's WHERE clause rendered as the SQL Postgres would receive. */
function updateWhereSql(): { sql: string; params: unknown[] } {
  return new PgDialect().sqlToQuery(updateWhere.mock.calls[0]?.[0] as SQL);
}

describe('cancelReport', () => {
  beforeEach(() => vi.clearAllMocks());

  it('cancels the owner’s running report', async () => {
    selectRows.mockResolvedValueOnce([{ userId: 'user-a', status: 'processing' }]);
    updateRows.mockResolvedValueOnce([{ id: 'r1' }]);

    expect(await cancelReport('r1', OWNER)).toEqual({ kind: 'cancelled' });
  });

  it('stops the waits of the scan, but only when the report was cancelled', async () => {
    await withScanStop('r1', async () => {
      selectRows.mockResolvedValue([{ userId: 'user-a', status: 'analyzing_ai' }]);
      updateRows.mockResolvedValueOnce([]);
      await cancelReport('r1', OWNER);
      expect(scanStopSignal()?.aborted).toBe(false);
      updateRows.mockResolvedValueOnce([{ id: 'r1' }]);
      await cancelReport('r1', OWNER);
      expect(scanStopSignal()?.aborted).toBe(true);
    });
  });

  it('treats another user’s report as not found and writes nothing', async () => {
    selectRows.mockResolvedValueOnce([{ userId: 'user-a', status: 'processing' }]);

    expect(await cancelReport('r1', OTHER)).toEqual({ kind: 'not_found' });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('scopes the update itself to the owner, not just the lookup', async () => {
    selectRows.mockResolvedValueOnce([{ userId: 'user-a', status: 'processing' }]);
    updateRows.mockResolvedValueOnce([{ id: 'r1' }]);

    await cancelReport('r1', OWNER);

    const { sql, params } = updateWhereSql();
    expect(sql).toContain('"analysis_reports"."user_id" = $1');
    expect(params[0]).toBe('user-a');
    // A real array parameter list, not the tuple that made Postgres reject
    // `status = ANY((...))` with error 42809 and every cancel return 500.
    expect(sql).toMatch(/"analysis_reports"\."status" in \(\$2, \$3, \$4, \$5, \$6\)/);
    expect(sql).toContain('"analysis_reports"."id" = $7');
  });

  it('refuses a finished report', async () => {
    selectRows.mockResolvedValueOnce([{ userId: 'user-a', status: 'complete' }]);

    expect(await cancelReport('r1', OWNER)).toEqual({
      kind: 'not_cancellable',
      status: 'complete',
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('reports a race as not cancellable when the update matches nothing', async () => {
    selectRows.mockResolvedValueOnce([{ userId: 'user-a', status: 'processing' }]);
    updateRows.mockResolvedValueOnce([]);

    expect(await cancelReport('r1', OWNER)).toEqual({
      kind: 'not_cancellable',
      status: 'already cancelled or completed',
    });
  });

  it('returns not found for a missing report', async () => {
    selectRows.mockResolvedValueOnce([]);

    expect(await cancelReport('missing', OWNER)).toEqual({ kind: 'not_found' });
  });

  it('lets an admin cancel any report', async () => {
    selectRows.mockResolvedValueOnce([{ userId: 'user-a', status: 'fetching' }]);
    updateRows.mockResolvedValueOnce([{ id: 'r1' }]);

    expect(await cancelReport('r1', { id: 'admin-1', role: 'admin' })).toEqual({
      kind: 'cancelled',
    });
  });
});
