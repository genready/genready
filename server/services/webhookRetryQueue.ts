/**
 * Claiming due webhook retries.
 *
 * Built with the query builder rather than raw SQL on purpose: raw rows come
 * back snake_case (`webhook_id`, `retry_count`) while the processor reads the
 * typed camelCase shape, and a raw `= ANY(${ids})` spreads a JS array into a
 * parameter list Postgres rejects. Both broke every retry before this module.
 */
import { and, asc, eq, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { webhookDeliveries, type WebhookDelivery } from '@shared/schemas/webhooks';

/** Deliveries handled per processor run. */
export const RETRY_BATCH_SIZE = 10;

/** A row left in 'processing' this long after its claim belongs to a crashed run. */
const STUCK_AFTER = sql`now() - interval '5 minutes'`;

interface SelectSource {
  select: (...args: any[]) => any;
}

/**
 * Pending rows whose retry time has come, plus rows a crashed run left in
 * 'processing', oldest first. SKIP LOCKED keeps two processors from taking
 * the same row.
 */
export function dueDeliveriesQuery(source: SelectSource) {
  return source
    .select()
    .from(webhookDeliveries)
    .where(
      or(
        and(
          eq(webhookDeliveries.deliveryStatus, 'pending'),
          lte(webhookDeliveries.nextRetryAt, sql`now()`),
        ),
        and(
          eq(webhookDeliveries.deliveryStatus, 'processing'),
          lte(webhookDeliveries.nextRetryAt, STUCK_AFTER),
        ),
      ),
    )
    .orderBy(asc(webhookDeliveries.nextRetryAt))
    .limit(RETRY_BATCH_SIZE)
    .for('update', { skipLocked: true });
}

export function claimedWhere(ids: number[]): SQL {
  return inArray(webhookDeliveries.id, ids) as SQL;
}

interface ClaimTx extends SelectSource {
  update: (...args: any[]) => any;
}

/**
 * Lock the due rows and mark them 'processing' inside the caller's
 * transaction. `nextRetryAt` moves to now so the stuck-row reclaim counts
 * from this claim, not from when the retry first fell due.
 */
export async function claimDueDeliveries(tx: ClaimTx): Promise<WebhookDelivery[]> {
  const rows: WebhookDelivery[] = await dueDeliveriesQuery(tx);
  if (rows.length === 0) return [];

  await tx
    .update(webhookDeliveries)
    .set({ deliveryStatus: 'processing', nextRetryAt: sql`now()` })
    .where(claimedWhere(rows.map((r) => r.id)));
  return rows;
}
