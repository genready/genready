import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { TransactionRollbackError } from 'drizzle-orm';

// A real drizzle query builder with no client: queries build SQL, never run.
vi.mock('../db', async () => {
  const { queryBuilder } = await import('./helpers/queryBuilder');
  return { db: queryBuilder(), pool: {} };
});
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../services/polarService', () => ({
  deleteCustomerByExternalId: vi.fn(),
  getCustomerState: vi.fn(),
  revokeSubscription: vi.fn(),
}));
vi.mock('../utils/pdfCache', () => ({ removeCachedPdfsForUser: vi.fn() }));

import { db } from '../db';
import { users } from '@shared/schemas/auth';
import { appEvents } from '@shared/schemas/analytics';
import {
  MAX_DELETIONS_PER_RUN,
  defaultCleanupDeps,
  runUnclaimedAccountCleanup,
  runUnclaimedCleanupGuarded,
  startUnclaimedAccountCleanupSchedule,
  unclaimedCandidatesQuery,
  unclaimedDeleteQuery,
  type UnclaimedCleanupDeps,
} from '../jobs/unclaimedAccountCleanup';
import type { DbExecutor } from '../dbExecutor';
import type { SQL } from 'drizzle-orm';

const NOW = new Date('2026-10-16T03:00:00Z');
const CUTOFF = new Date('2026-09-16T03:00:00Z');
const user = (id: string) => ({ id, avatar: null, brandLogo: null });

function deps(over: Partial<UnclaimedCleanupDeps> = {}): UnclaimedCleanupDeps & { logs: string[] } {
  const logs: string[] = [];
  return {
    findCandidates: vi.fn(async () => [user('u1')]),
    checkBilling: vi.fn(async () => 'none' as const),
    revokeSubscriptions: vi.fn(async () => 0),
    deleteBillingCustomer: vi.fn(async () => true),
    deleteRows: vi.fn(async () => true),
    removeFile: vi.fn(async () => {}),
    removeCachedPdfs: vi.fn(async () => {}),
    purgeScanTokens: vi.fn(async () => 0),
    log: (m: string) => logs.push(m),
    logs,
    ...over,
  };
}

const mockDb = db as unknown as DbExecutor;

const CONDITIONS = [
  '"users"."created_via" = $',
  '"users"."claimed_at" is null',
  '"users"."password" is null',
  '"users"."google_id" is null',
  '"users"."plan" = $',
  '"users"."role" = $',
  '"users"."created_at" < $',
];

beforeEach(() => vi.clearAllMocks());

describe('the conditions', () => {
  it('selects at most 100 unclaimed, password-less, Google-less, Free, non-admin accounts older than 30 days', () => {
    const q = unclaimedCandidatesQuery(mockDb, CUTOFF).toSQL();
    for (const part of [...CONDITIONS, 'limit $']) {
      expect(q.sql).toContain(part);
    }
    expect(q.params).toEqual(
      expect.arrayContaining([
        'wordpress',
        'free',
        'user',
        CUTOFF.toISOString(),
        MAX_DELETIONS_PER_RUN,
      ]),
    );
    expect(MAX_DELETIONS_PER_RUN).toBe(100);
  });

  it('repeats every condition in the delete', () => {
    const q = unclaimedDeleteQuery(mockDb, 'u1', CUTOFF).toSQL();
    expect(q.sql).toMatch(/^delete from "users" where/);
    for (const part of ['"users"."id" = $', ...CONDITIONS]) {
      expect(q.sql).toContain(part);
    }
    expect(q.params).toEqual(
      expect.arrayContaining(['u1', 'wordpress', 'free', 'user', CUTOFF.toISOString()]),
    );
  });

  it('the default select uses the conditions and the run limit', () => {
    const query = defaultCleanupDeps.findCandidates(CUTOFF, 7) as unknown as {
      toSQL(): { sql: string; params: unknown[] };
    };
    const q = query.toSQL();
    for (const part of CONDITIONS) expect(q.sql).toContain(part);
    expect(q.params).toContain(7);
  });
});

/** A transaction handle whose user delete answers with `deletedRows`. */
function fakeTransaction(deletedRows: { id: string }[], RollbackError = TransactionRollbackError) {
  const deletes: unknown[] = [];
  let userWhere: SQL | undefined;
  const tx = {
    delete: vi.fn((table: unknown) => {
      deletes.push(table);
      return {
        where: vi.fn((where: SQL) => {
          if (table === users) userWhere = where;
          return Object.assign(Promise.resolve([]), {
            returning: vi.fn(async () => (table === users ? deletedRows : [])),
          });
        }),
      };
    }),
    // The history of the account keeps only the days.
    update: vi.fn(() => ({ set: () => ({ where: async () => [] }) })),
    rollback: vi.fn(() => {
      throw new RollbackError();
    }),
  };
  const spy = vi
    .spyOn(db, 'transaction')
    .mockImplementation((async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)) as never);
  return { tx, deletes, spy, userWhere: () => userWhere };
}

describe('the delete transaction', () => {
  it('deletes app_events, then the user with every condition repeated', async () => {
    const t = fakeTransaction([{ id: 'u1' }]);
    expect(await defaultCleanupDeps.deleteRows('u1', CUTOFF)).toBe(true);
    expect(t.deletes).toEqual([appEvents, users]);
    expect(t.tx.rollback).not.toHaveBeenCalled();
    const where = db.delete(users).where(t.userWhere()).toSQL();
    for (const part of ['"users"."id" = $', ...CONDITIONS]) expect(where.sql).toContain(part);
    expect(where.params).toEqual(expect.arrayContaining(['u1', CUTOFF.toISOString()]));
    t.spy.mockRestore();
  });

  it('rolls back and keeps the account when the conditions find no row', async () => {
    const t = fakeTransaction([]);
    expect(await defaultCleanupDeps.deleteRows('u1', CUTOFF)).toBe(false);
    expect(t.deletes).toEqual([appEvents, users]);
    expect(t.tx.rollback).toHaveBeenCalledTimes(1);
    t.spy.mockRestore();
  });

  it('knows the rollback error of another copy of drizzle, which tsx can load', async () => {
    const other = createRequire(import.meta.url)('drizzle-orm') as typeof import('drizzle-orm');
    expect(other.TransactionRollbackError).not.toBe(TransactionRollbackError);
    const t = fakeTransaction([], other.TransactionRollbackError);
    expect(await defaultCleanupDeps.deleteRows('u1', CUTOFF)).toBe(false);
    t.spy.mockRestore();
  });

  it('passes a database error on, so the account is kept and logged', async () => {
    const spy = vi.spyOn(db, 'transaction').mockRejectedValue(new Error('connection reset'));
    await expect(defaultCleanupDeps.deleteRows('u1', CUTOFF)).rejects.toThrow('connection reset');
    spy.mockRestore();
  });
});

describe('runUnclaimedAccountCleanup', () => {
  it('deletes an unclaimed account older than 30 days after the billing steps', async () => {
    const d = deps();
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(d.findCandidates).toHaveBeenCalledWith(CUTOFF, 100);
    expect(d.checkBilling).toHaveBeenCalledWith('u1');
    expect(d.revokeSubscriptions).toHaveBeenCalledWith('u1');
    expect(d.deleteBillingCustomer).toHaveBeenCalledWith('u1');
    expect(d.deleteRows).toHaveBeenCalledWith('u1', CUTOFF);
    expect(d.removeCachedPdfs).toHaveBeenCalledWith('u1');
    expect(report.deleted).toEqual(['u1']);
  });

  it('skips an account with a renewing subscription', async () => {
    const d = deps({ checkBilling: vi.fn(async () => 'renewing' as const) });
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(report.skipped).toEqual(['u1']);
    expect(d.revokeSubscriptions).not.toHaveBeenCalled();
    expect(d.deleteRows).not.toHaveBeenCalled();
  });

  it('skips an account after a billing error, until the next run', async () => {
    const d = deps({
      revokeSubscriptions: vi.fn(async () => Promise.reject(new Error('Polar 500'))),
    });
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(report.skipped).toEqual(['u1']);
    expect(d.deleteRows).not.toHaveBeenCalled();
  });

  it('logs the billing error with the user ID and no email', async () => {
    const d = deps({
      checkBilling: vi.fn(async () =>
        Promise.reject(new Error('Polar 500 for customer ann@example.com')),
      ),
    });
    await runUnclaimedAccountCleanup(NOW, d);
    const failure = d.logs.find((m) => m.includes('billing step failed'));
    expect(failure).toContain('u1');
    expect(failure).toContain('Polar 500 for customer');
    expect(d.logs.join('\n')).not.toContain('@');
  });

  it('keeps an account claimed between the select and the delete, and its files', async () => {
    const d = deps({ deleteRows: vi.fn(async () => false) });
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(report.kept).toEqual(['u1']);
    expect(report.deleted).toEqual([]);
    expect(d.removeCachedPdfs).not.toHaveBeenCalled();
    expect(d.removeFile).not.toHaveBeenCalled();
  });

  it('keeps an account after a database error and logs the error with the user ID', async () => {
    const d = deps({ deleteRows: vi.fn(async () => Promise.reject(new Error('db timeout'))) });
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(report.kept).toEqual(['u1']);
    const failure = d.logs.find((m) => m.includes('db timeout'));
    expect(failure).toContain('u1');
  });

  it('deletes at most 100 accounts in a run', async () => {
    const many = Array.from({ length: 150 }, (_, i) => user(`u${i}`));
    const d = deps({ findCandidates: vi.fn(async () => many) });
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(report.deleted).toHaveLength(100);
    expect(d.deleteRows).toHaveBeenCalledTimes(100);
  });

  it('removes scan token rows older than 30 days', async () => {
    const d = deps({ purgeScanTokens: vi.fn(async () => 4) });
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(d.purgeScanTokens).toHaveBeenCalledWith(CUTOFF);
    expect(report.scanTokensRemoved).toBe(4);
  });

  it('logs counts and user IDs, never an email', async () => {
    const d = deps();
    await runUnclaimedAccountCleanup(NOW, d);
    expect(d.logs.join('\n')).toContain('u1');
    expect(d.logs.join('\n')).not.toContain('@');
  });

  it('runs on schedule while the kill switch is off', async () => {
    vi.stubEnv('WP_ANON_ONBOARDING', '0');
    const find = vi.spyOn(defaultCleanupDeps, 'findCandidates').mockResolvedValue([]);
    const purge = vi.spyOn(defaultCleanupDeps, 'purgeScanTokens').mockResolvedValue(0);
    const log = vi.spyOn(defaultCleanupDeps, 'log').mockImplementation(() => {});
    let timer: NodeJS.Timeout | undefined;
    try {
      timer = startUnclaimedAccountCleanupSchedule();
      await vi.waitFor(() => expect(purge).toHaveBeenCalledTimes(1));
      expect(find).toHaveBeenCalledTimes(1);
    } finally {
      clearInterval(timer);
      find.mockRestore();
      purge.mockRestore();
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('skips a run while the previous run is still going', async () => {
    let release!: () => void;
    const slow = deps({
      findCandidates: vi.fn(() => new Promise<never[]>((r) => (release = () => r([])))),
    });
    const first = runUnclaimedCleanupGuarded(slow);
    expect(await runUnclaimedCleanupGuarded(slow)).toBeNull();
    release();
    expect(await first).not.toBeNull();
    expect(await runUnclaimedCleanupGuarded(deps())).not.toBeNull();
  });
});

describe('start-up', () => {
  it('starts the schedule in server/startJobs.ts, with no kill switch around it', () => {
    const read = (file: string) => readFileSync(resolve(__dirname, '..', file), 'utf8');
    expect(read('startJobs.ts')).toContain('startUnclaimedAccountCleanupSchedule();');
    expect(read('startJobs.ts') + read('index.ts')).not.toContain('wpOnboardingEnabled');
  });
});

describe('a self-hosted copy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('deletes no account and asks no billing service, but still removes old scan tokens', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const d = deps({ purgeScanTokens: vi.fn(async () => 4) });
    const report = await runUnclaimedAccountCleanup(NOW, d);
    expect(report).toEqual({ deleted: [], kept: [], skipped: [], scanTokensRemoved: 4 });
    expect(d.findCandidates).not.toHaveBeenCalled();
    expect(d.checkBilling).not.toHaveBeenCalled();
    expect(d.deleteRows).not.toHaveBeenCalled();
  });
});
