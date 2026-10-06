import { describe, it, expect, vi } from 'vitest';
import { PgDialect, QueryBuilder } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

import {
  RETRY_BATCH_SIZE,
  claimDueDeliveries,
  dueDeliveriesQuery,
  claimedWhere,
} from '../services/webhookRetryQueue';

const toSql = (s: SQL) => new PgDialect().sqlToQuery(s);

describe('webhook retry queue', () => {
  it('selects due and stuck rows oldest first, locking them for this processor only', () => {
    const { sql } = dueDeliveriesQuery(new QueryBuilder()).toSQL();

    expect(sql).toMatch(
      /"delivery_status" = \$\d+ and "webhook_deliveries"\."next_retry_at" <= now\(\)/,
    );
    expect(sql).toMatch(/"delivery_status" = \$\d+ and .*now\(\) - interval '5 minutes'/);
    expect(sql).toMatch(/order by "webhook_deliveries"\."next_retry_at" asc/);
    expect(sql).toMatch(new RegExp(`limit \\$\\d+ for update skip locked$`));
  });

  // The regression: `= ANY(${ids})` spread the array into a parameter list,
  // so Postgres got a bare "6" where it wanted an array and every run failed.
  it('binds every claimed id as its own parameter', () => {
    const { sql, params } = toSql(claimedWhere([6, 7, 9]));

    expect(sql).toBe('"webhook_deliveries"."id" in ($1, $2, $3)');
    expect(params).toEqual([6, 7, 9]);
  });

  it('returns typed rows, so the caller reads webhookId and retryCount, not snake_case', async () => {
    const row = { id: 6, webhookId: 'wh-1', retryCount: 0, event: 'report.completed' };
    const set = vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) }));
    const tx = fakeTx([row], set);

    const claimed = await claimDueDeliveries(tx as any);

    expect(claimed).toEqual([row]);
    expect(claimed[0].webhookId).toBe('wh-1');
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ deliveryStatus: 'processing' }));
  });

  it('writes nothing when no delivery is due', async () => {
    const set = vi.fn();
    const tx = fakeTx([], set);

    await expect(claimDueDeliveries(tx as any)).resolves.toEqual([]);
    expect(set).not.toHaveBeenCalled();
  });

  it('claims a bounded batch per run', () => {
    expect(RETRY_BATCH_SIZE).toBe(10);
  });
});

/** A transaction stand-in: the select chain resolves to `rows`, update records its `set`. */
function fakeTx(rows: unknown[], set: ReturnType<typeof vi.fn>) {
  const chain: any = {};
  for (const step of ['from', 'where', 'orderBy', 'limit']) chain[step] = () => chain;
  chain.for = () => Promise.resolve(rows);
  return { select: () => chain, update: () => ({ set }) };
}
