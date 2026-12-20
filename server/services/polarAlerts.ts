/**
 * Operator alerting for the Polar billing integration.
 *
 * Billing fails quietly by nature. A rotated webhook secret, a disabled
 * endpoint, or an event payload we cannot parse produces no user-visible
 * symptom - the customer pays and simply is not upgraded, and nobody finds out
 * until they complain. These alerts put that failure in the operator's inbox
 * instead of a log file nobody is reading.
 *
 * Delivery reuses the Resend transactional sender the rest of the app already
 * uses, so there is no new infrastructure to run or monitor.
 */

import { sendTransactionalEmail } from '../auth';

export type PolarAlertKind =
  | 'webhook_signature_invalid'
  | 'webhook_unparseable'
  | 'webhook_handler_failed'
  | 'checkout_failed'
  | 'portal_failed'
  | 'sync_failed'
  | 'change_failed'
  | 'many_subscriptions'
  | 'payment_for_missing_account'
  | 'unmapped_product'
  | 'duplicate_product';

/**
 * One email per kind per window. Two reasons this has to exist: the
 * signature-invalid path is reachable by anyone who can POST to the endpoint,
 * and a genuine outage (secret drift, DB down) fails on every single delivery
 * Polar attempts. Without throttling either one floods the inbox and gets the
 * alerts filtered away, which is worse than not sending them.
 */
const THROTTLE_MS = 30 * 60 * 1000;

const lastSentAt = new Map<PolarAlertKind, number>();

/** Test seam: clears throttle state between cases. */
export function resetPolarAlertThrottle(): void {
  lastSentAt.clear();
}

function alertRecipient(): string | undefined {
  return process.env.ALERT_EMAIL || process.env.MAIL_FROM;
}

const SUBJECTS: Record<PolarAlertKind, string> = {
  webhook_signature_invalid: 'Polar webhook signature rejected',
  webhook_unparseable: 'Polar webhook received but not understood',
  webhook_handler_failed: 'Polar webhook handler failed',
  checkout_failed: 'Polar checkout could not be created',
  portal_failed: 'Polar billing portal could not be opened',
  sync_failed: 'Polar plan reconciliation failed',
  change_failed: 'Polar plan change failed',
  many_subscriptions: 'Customer holds more than one live paid Polar subscription',
  payment_for_missing_account: 'Polar payment for a GenReady account that no longer exists',
  unmapped_product: 'Polar product with no GenReady plan',
  duplicate_product: 'Two Polar product env vars hold the same product ID',
};

const GUIDANCE: Record<PolarAlertKind, string> = {
  webhook_signature_invalid:
    'Usually means POLAR_WEBHOOK_SECRET no longer matches the endpoint secret in Polar - check that the running process has the current value (a plain `pm2 restart` does NOT reload .env; use `pm2 startOrRestart ecosystem.config.cjs --only genready --update-env`). Polar disables endpoints that keep failing.',
  webhook_unparseable:
    'The request was signed with your webhook secret, which normally means it came from Polar - though the connectivity probe (npm run polar:probe) signs the same way, so check whether someone just ran it. The payload did not match the installed SDK schema. It was acknowledged so the endpoint stays enabled - but if it was a real subscription event, a customer may not have been upgraded. Check whether @polar-sh/sdk needs updating.',
  webhook_handler_failed:
    'The event was understood but applying it failed (database or storage error). Polar will retry, but repeated failures get the endpoint disabled.',
  checkout_failed:
    'A customer tried to subscribe and could not. Check the Polar product IDs in .env and that POLAR_ACCESS_TOKEN still has checkout permissions.',
  portal_failed:
    'A customer tried to manage their subscription and could not. Check POLAR_ACCESS_TOKEN permissions.',
  sync_failed:
    'The safety net that re-syncs a plan from Polar when a webhook is missed could not reach Polar. Plans still update by webhook, but a missed event will no longer self-correct. Check POLAR_ACCESS_TOKEN and Polar API availability.',
  change_failed:
    'A customer tried to change or undo a plan in GenReady and Polar refused or did not answer. Nothing changed for the customer. Check POLAR_ACCESS_TOKEN permissions (subscriptions:write) and Polar API availability.',
  many_subscriptions:
    'A customer holds two or more live paid subscriptions, so a plan change in GenReady was refused. Cancel the extra subscription in Polar (and refund it if needed).',
  payment_for_missing_account:
    'A subscription became active, or an order was paid, for a GenReady user ID that is not in the database. The likeliest cause is someone deleting their account while a checkout was still open in another tab. Nobody receives access for this payment. Find the customer in Polar by external ID, then cancel and refund the subscription.',
  unmapped_product:
    'A customer holds a Polar product whose ID is in no POLAR_*_PRODUCT_ID env value, so the server cannot tell which plan it is. Their plan was kept, not lowered. Add the product ID to .env and run `pm2 startOrRestart ecosystem.config.cjs --only genready --update-env`.',
  duplicate_product:
    'Two POLAR_*_PRODUCT_ID env values hold the same product ID, so a webhook for that product maps to the first plan only. Set the correct ID in .env and run `pm2 startOrRestart ecosystem.config.cjs --only genready --update-env`.',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Email the operator about a Polar integration failure.
 *
 * Never throws and never rejects: this is called from inside error handlers on
 * the webhook and checkout paths, and an alerting failure must not turn a
 * recoverable problem into a broken request.
 */
export async function alertPolarIssue(
  kind: PolarAlertKind,
  summary: string,
  detail?: string,
): Promise<void> {
  try {
    const now = Date.now();
    const last = lastSentAt.get(kind);
    if (last !== undefined && now - last < THROTTLE_MS) return;
    // Stamp before awaiting so concurrent failures cannot slip past the check.
    lastSentAt.set(kind, now);

    const to = alertRecipient();
    if (!to) {
      console.warn(`[Polar] Alert not sent (no ALERT_EMAIL or MAIL_FROM configured): ${summary}`);
      return;
    }

    const subject = `[GenReady] ${SUBJECTS[kind]}`;
    const when = new Date(now).toISOString();
    const detailLine = detail ? `\n\nDetail: ${detail}` : '';
    const text = `${SUBJECTS[kind]}\n\nWhat happened: ${summary}${detailLine}\n\nWhen: ${when}\n\nWhat to check: ${GUIDANCE[kind]}\n\nPolar dashboard: https://polar.sh/dashboard`;

    const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 640px;">
        <h2 style="margin-bottom: 12px;">${escapeHtml(SUBJECTS[kind])}</h2>
        <p style="margin-top: 0;"><strong>What happened:</strong> ${escapeHtml(summary)}</p>
        ${detail ? `<p><strong>Detail:</strong> <code>${escapeHtml(detail)}</code></p>` : ''}
        <p><strong>When:</strong> ${escapeHtml(when)}</p>
        <p><strong>What to check:</strong> ${escapeHtml(GUIDANCE[kind])}</p>
        <p style="color:#6b7280;font-size:13px;">Further alerts of this type are suppressed for 30 minutes.</p>
      </div>
    `;

    await sendTransactionalEmail({ to, subject, html, text });
    console.log(`[Polar] Alert emailed to ${to}: ${kind}`);
  } catch (err: any) {
    console.error('[Polar] Failed to send alert email:', err?.message ?? err);
  }
}
