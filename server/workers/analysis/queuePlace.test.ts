import { afterEach, describe, it, expect, vi } from 'vitest';
import { PgDialect, QueryBuilder } from 'drizzle-orm/pg-core';
import { db } from '../../db';
import {
  estimateStartSeconds,
  nextQueuedReport,
  queueOrder,
  queueOwner,
  staleQueued,
  type QueuedScan,
  MAX_QUEUED_MINUTES,
} from './queuePlace';

// A query builder with no connection: the queries render to SQL text.
vi.mock('../../db', async () => {
  const { QueryBuilder: QB } = await import('drizzle-orm/pg-core');
  return { db: new QB() };
});

const dialect = new PgDialect();
const render = (fragment: Parameters<PgDialect['sqlToQuery']>[0]) => dialect.sqlToQuery(fragment);

describe('estimated wait before a queued scan starts', () => {
  it('frees a place every typical scan time divided by the scans that run at once', () => {
    // 3 scans at once, 18 s each: a place frees about every 6 s.
    expect(estimateStartSeconds(1, 3, 18)).toBe(6);
    expect(estimateStartSeconds(4, 3, 18)).toBe(24);
  });

  it('never says 0 seconds: the scan has not started yet', () => {
    expect(estimateStartSeconds(1, 3, 1)).toBe(1);
  });

  it('treats a capacity below 1 as 1', () => {
    expect(estimateStartSeconds(2, 0, 10)).toBe(20);
  });
});

describe('queue order', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 5, 12, minute));
  const scan = (id: string, owner: string, minute: number, priority = false): QueuedScan => ({
    id,
    owner,
    priority,
    createdAt: at(minute),
  });
  const ids = (scans: QueuedScan[]) => scans.map((s) => s.id);

  it('takes one scan from each owner in turn, oldest first', () => {
    const queued = [
      scan('a1', 'A', 1),
      scan('a2', 'A', 2),
      scan('a3', 'A', 3),
      scan('b1', 'B', 4),
      scan('b2', 'B', 5),
    ];
    expect(ids(queueOrder(queued, new Map()))).toEqual(['a1', 'b1', 'a2', 'b2', 'a3']);
  });

  it('does not let a priority account with many scans hold the line', () => {
    // A priority account queued 50 scans and runs 3. A free scan arrives last.
    const queued = [
      ...Array.from({ length: 50 }, (_, i) => scan(`p${i}`, 'P', i, true)),
      scan('f1', 'F', 59),
    ];
    expect(queueOrder(queued, new Map([['P', 3]]))[0].id).toBe('f1');
  });

  it('starts a priority scan first among scans of the same turn', () => {
    const queued = [scan('free', 'A', 1), scan('paid', 'B', 2, true)];
    expect(ids(queueOrder(queued, new Map()))).toEqual(['paid', 'free']);
  });

  it('counts the scans an owner has running as turns already taken', () => {
    const queued = [scan('a1', 'A', 1), scan('b1', 'B', 2), scan('b2', 'B', 3)];
    expect(ids(queueOrder(queued, new Map([['A', 2]])))).toEqual(['b1', 'b2', 'a1']);
  });

  it('keeps scans without an account apart by session, or by scan', () => {
    expect(queueOwner({ id: 'r1', userId: 'u1', sessionId: 's1' })).toBe('user:u1');
    expect(queueOwner({ id: 'r1', userId: null, sessionId: 's1' })).toBe('session:s1');
    expect(queueOwner({ id: 'r1', userId: null, sessionId: null })).toBe('report:r1');
  });

  it('fails queued scans older than the limit', () => {
    const { sql, params } = render(staleQueued);
    expect(sql).toContain('"analysis_reports"."status" = $1');
    expect(sql).toContain('make_interval(mins => $2)');
    expect(params).toEqual(['queued', MAX_QUEUED_MINUTES]);
  });
});

describe('the priority of a plan', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Two waiting scans: the older one of a Free user, the newer one of a user with a paid plan. */
  const first = async () => {
    const row = (id: string, plan: string, minute: number) => ({
      id,
      userId: id,
      sessionId: null,
      status: 'queued',
      createdAt: new Date(Date.UTC(2026, 11, 5, 12, minute)),
      plan,
    });
    const chain: Record<string, unknown> = {};
    for (const step of ['from', 'leftJoin', 'where', 'orderBy']) chain[step] = () => chain;
    chain.limit = async () => [row('older-free', 'free', 1), row('newer-pro', 'pro1', 2)];
    vi.spyOn(db, 'select').mockReturnValue(chain as never);
    return (await nextQueuedReport())[0].id;
  };

  it('puts a paid plan first in the cloud', async () => {
    expect(await first()).toBe('newer-pro');
  });

  it('is the same for every user of a self-hosted copy', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(await first()).toBe('older-free');
  });
});
