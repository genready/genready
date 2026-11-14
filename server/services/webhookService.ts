import { randomBytes, createHmac } from 'crypto';
import { db } from '../db';
import { apiWebhooks, webhookDeliveries } from '@shared/schemas/webhooks';
import { apiKeys } from '@shared/schemas/api';
import { eq, and, desc, sql, isNull } from 'drizzle-orm';
import { validateURL } from '../utils/urlSecurity';
import { readBoundedBody } from '../utils/boundedBody';
import { workerLogger } from '../utils/logger';
import { encryptSecret, decryptSecret } from '../lib/crypto';
import { claimDueDeliveries } from './webhookRetryQueue';
import { WEBHOOK_EVENT_IDS } from '@shared/webhookEvents';

// finding.regressed: a problem that was confirmed fixed has come back. The one
// finding transition worth interrupting somebody for.
export const KNOWN_WEBHOOK_EVENTS = WEBHOOK_EVENT_IDS;
export type WebhookEvent = (typeof KNOWN_WEBHOOK_EVENTS)[number];

function assertKnownEvents(events: string[]): void {
  const invalid = events.filter((e) => !KNOWN_WEBHOOK_EVENTS.includes(e as WebhookEvent));
  if (invalid.length > 0) {
    throw new Error(
      `Invalid webhook events: ${invalid.join(', ')}. Allowed: ${KNOWN_WEBHOOK_EVENTS.join(', ')}`,
    );
  }
}

// ── Webhook Registration ────────────────────────────────────────────────────

export async function createWebhook(
  apiKeyId: string,
  userId: string,
  url: string,
  events: string[] = ['report.completed'],
): Promise<{ webhook: typeof apiWebhooks.$inferSelect; secret: string }> {
  // Validate HTTPS-only
  if (!url.startsWith('https://')) {
    throw new Error('Webhook URL must use HTTPS');
  }

  // Validate URL safety (no private IPs, etc.)
  const urlValidation = await validateURL(url);
  if (!urlValidation.isValid) {
    throw new Error(urlValidation.error || 'Invalid webhook URL');
  }

  assertKnownEvents(events);

  // The key must belong to the caller and still be live. Without this, anyone
  // who learned another user's key id could subscribe to that user's report
  // events, and the one-webhook-per-key rule below would lock the owner out.
  // Checked before the duplicate lookup so "already exists" never confirms
  // that someone else's key id is real.
  const [ownedKey] = await db
    .select({ id: apiKeys.id })
    .from(apiKeys)
    .where(and(eq(apiKeys.id, apiKeyId), eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)))
    .limit(1);
  if (!ownedKey) {
    throw new Error('API key not found');
  }

  // Check for existing webhook on this API key
  const existing = await db
    .select()
    .from(apiWebhooks)
    .where(eq(apiWebhooks.apiKeyId, apiKeyId))
    .limit(1);

  if (existing.length > 0) {
    throw new Error('A webhook already exists for this API key. Delete it first or update it.');
  }

  // Generate HMAC secret (32 random hex bytes = 64 hex chars)
  const secret = randomBytes(32).toString('hex');
  const encryptedSecret = encryptSecret(secret);

  const [webhook] = await db
    .insert(apiWebhooks)
    .values({
      apiKeyId,
      userId,
      url,
      secret: encryptedSecret,
      events,
    })
    .returning();

  // Return plaintext secret to show the user once; DB stores encrypted form
  return { webhook, secret };
}

export async function updateWebhook(
  webhookId: string,
  userId: string,
  updates: { url?: string; events?: string[]; active?: boolean },
): Promise<typeof apiWebhooks.$inferSelect> {
  if (updates.url) {
    if (!updates.url.startsWith('https://')) {
      throw new Error('Webhook URL must use HTTPS');
    }
    const urlValidation = await validateURL(updates.url);
    if (!urlValidation.isValid) {
      throw new Error(urlValidation.error || 'Invalid webhook URL');
    }
  }

  const setValues: Record<string, any> = { updatedAt: new Date() };
  if (updates.url !== undefined) setValues.url = updates.url;
  if (updates.events !== undefined) assertKnownEvents(updates.events);
  if (updates.events !== undefined) setValues.events = updates.events;
  if (updates.active !== undefined) {
    setValues.active = updates.active;
    // Reset failCount when re-activating
    if (updates.active) setValues.failCount = 0;
  }

  const [updated] = await db
    .update(apiWebhooks)
    .set(setValues)
    .where(and(eq(apiWebhooks.id, webhookId), eq(apiWebhooks.userId, userId)))
    .returning();

  if (!updated) {
    throw new Error('Webhook not found');
  }

  return updated;
}

export async function deleteWebhook(webhookId: string, userId: string): Promise<boolean> {
  const result = await db
    .delete(apiWebhooks)
    .where(and(eq(apiWebhooks.id, webhookId), eq(apiWebhooks.userId, userId)))
    .returning({ id: apiWebhooks.id });

  return result.length > 0;
}

export async function getWebhook(
  apiKeyId: string,
): Promise<typeof apiWebhooks.$inferSelect | null> {
  const [webhook] = await db
    .select()
    .from(apiWebhooks)
    .where(eq(apiWebhooks.apiKeyId, apiKeyId))
    .limit(1);

  return webhook || null;
}

export async function getWebhookById(
  webhookId: string,
): Promise<typeof apiWebhooks.$inferSelect | null> {
  const [webhook] = await db
    .select()
    .from(apiWebhooks)
    .where(eq(apiWebhooks.id, webhookId))
    .limit(1);

  return webhook || null;
}

export async function listWebhooks(userId: string): Promise<(typeof apiWebhooks.$inferSelect)[]> {
  return db
    .select()
    .from(apiWebhooks)
    .where(eq(apiWebhooks.userId, userId))
    .orderBy(apiWebhooks.createdAt);
}

// ── Webhook Delivery ────────────────────────────────────────────────────────

// Backoff schedule for retries: 30s, 2min, 10min
const RETRY_BACKOFFS_MS = [30_000, 120_000, 600_000];
const MAX_RETRIES = RETRY_BACKOFFS_MS.length;
const MAX_FAIL_COUNT = 10; // auto-deactivate after this many consecutive failures

/** Add +/- 20% random jitter to prevent thundering herd on retries */
function addJitter(baseMs: number): number {
  const jitterRange = baseMs * 0.2;
  return Math.round(baseMs + Math.random() * jitterRange * 2 - jitterRange);
}

/**
 * Attempt a single HTTP delivery to the webhook endpoint.
 * Returns result without any retry scheduling — caller decides what to do.
 */
/** Delivery budget for the whole exchange: connect, headers and body. */
const WEBHOOK_TIMEOUT_MS = 10_000;
/** Only the first 1000 characters are stored; read a little more, never all. */
const WEBHOOK_REPLY_MAX_BYTES = 4096;

/**
 * Read a short prefix of the receiver's reply. The receiver is a URL the user
 * chose, so its body can be huge, gzip-expanded or never-ending: the read is
 * capped and must finish inside the delivery budget (security audit run-2).
 */
async function readReceiverReply(response: Response, startTime: number): Promise<string | null> {
  try {
    const { body } = await readBoundedBody(
      response,
      WEBHOOK_REPLY_MAX_BYTES,
      startTime + WEBHOOK_TIMEOUT_MS,
    );
    return body.slice(0, 1000);
  } catch {
    return null; // body read failed or timed out: not critical
  }
}

async function attemptDelivery(
  webhook: typeof apiWebhooks.$inferSelect,
  event: string,
  payload: Record<string, any>,
  attempt: number,
): Promise<{ statusCode: number | null; responseBody: string | null; durationMs: number }> {
  // Re-validate at delivery time: DNS may have been re-pointed at a private
  // address since registration (rebinding). Residual TOCTOU between this
  // resolve and the fetch below remains — full mitigation would require a
  // custom undici dispatcher that pins the resolved IP (follow-up).
  const revalidation = await validateURL(webhook.url);
  if (!revalidation.isValid) {
    return {
      statusCode: null,
      responseBody: `Delivery blocked: ${revalidation.error || 'URL failed safety validation'}`,
      durationMs: 0,
    };
  }

  const payloadJson = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const plaintextSecret = decryptSecret(webhook.secret);
  const signedPayload = `${timestamp}.${payloadJson}`;
  const signature = createHmac('sha256', plaintextSecret).update(signedPayload).digest('hex');

  const deliveryId = `whd_${Date.now()}_${attempt}`;
  const startTime = Date.now();
  let statusCode: number | null = null;
  let responseBody: string | null = null;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

    const response = await fetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GenReady-Signature': `sha256=${signature}`,
        'X-GenReady-Event': event,
        'X-GenReady-Delivery': deliveryId,
        'X-GenReady-Timestamp': timestamp,
        'User-Agent': 'GenReady-Webhook/1.0',
      },
      body: payloadJson,
      signal: controller.signal,
      redirect: 'manual',
    });

    clearTimeout(timeoutId);
    statusCode = response.status;
    responseBody = await readReceiverReply(response, startTime);
  } catch (err) {
    responseBody = err instanceof Error ? err.message.slice(0, 1000) : 'Unknown error';
  }

  return { statusCode, responseBody, durationMs: Date.now() - startTime };
}

export async function deliverWebhook(
  webhookId: string,
  event: string,
  payload: Record<string, any>,
): Promise<void> {
  const webhook = await getWebhookById(webhookId);
  if (!webhook || !webhook.active) return;

  // Check if auto-deactivation needed
  if (webhook.failCount >= MAX_FAIL_COUNT) {
    workerLogger.warn(
      `Webhook ${webhookId} auto-deactivated after ${webhook.failCount} consecutive failures`,
    );
    await db
      .update(apiWebhooks)
      .set({ active: false, updatedAt: new Date() })
      .where(eq(apiWebhooks.id, webhookId));
    return;
  }

  // Immediate first attempt
  const { statusCode, responseBody, durationMs } = await attemptDelivery(
    webhook,
    event,
    payload,
    1,
  );
  const isSuccess = statusCode !== null && statusCode >= 200 && statusCode < 300;

  // Log delivery attempt
  const [deliveryRow] = await db
    .insert(webhookDeliveries)
    .values({
      webhookId,
      event,
      reportId: payload.reportId || null,
      payload: payload as any,
      statusCode,
      responseBody,
      attempt: 1,
      durationMs,
      deliveryStatus: isSuccess ? 'delivered' : 'pending',
      retryCount: 0,
      nextRetryAt: isSuccess ? null : new Date(Date.now() + addJitter(RETRY_BACKOFFS_MS[0])),
    })
    .returning({ id: webhookDeliveries.id })
    .catch((err) => {
      workerLogger.error({ err }, 'Failed to log webhook delivery');
      return [];
    });

  if (isSuccess) {
    // Reset fail count, update last delivery info
    await db
      .update(apiWebhooks)
      .set({
        failCount: 0,
        lastDeliveryAt: new Date(),
        lastDeliveryStatus: statusCode,
        updatedAt: new Date(),
      })
      .where(eq(apiWebhooks.id, webhookId));
  } else {
    // Increment fail count — retry will be picked up by the processor
    await db
      .update(apiWebhooks)
      .set({
        failCount: sql`${apiWebhooks.failCount} + 1`,
        lastDeliveryAt: new Date(),
        lastDeliveryStatus: statusCode,
        updatedAt: new Date(),
      })
      .where(eq(apiWebhooks.id, webhookId));

    if (deliveryRow) {
      workerLogger.info(
        `Webhook ${webhookId} delivery failed, queued for retry (delivery #${deliveryRow.id})`,
      );
    }
  }
}

// ── DB-Backed Retry Processor ───────────────────────────────────────────────

let retryInterval: ReturnType<typeof setInterval> | null = null;

async function processRetryQueue(): Promise<void> {
  try {
    // Phase 1: atomically claim due rows (FOR UPDATE SKIP LOCKED), including
    // rows a crashed run left in 'processing'. See webhookRetryQueue.ts.
    const due = await db.transaction((tx) => claimDueDeliveries(tx));

    // Phase 2: Deliver outside the transaction (no row locks held during HTTP calls)
    for (const delivery of due) {
      try {
        const webhook = await getWebhookById(delivery.webhookId);
        if (!webhook || !webhook.active) {
          // Webhook gone or disabled — mark as failed
          await db
            .update(webhookDeliveries)
            .set({ deliveryStatus: 'failed', nextRetryAt: null })
            .where(eq(webhookDeliveries.id, delivery.id));
          continue;
        }

        const attemptNum = delivery.retryCount + 2; // retryCount 0 = 2nd attempt, etc.
        const { statusCode, responseBody, durationMs } = await attemptDelivery(
          webhook,
          delivery.event,
          delivery.payload as Record<string, any>,
          attemptNum,
        );

        const isSuccess = statusCode !== null && statusCode >= 200 && statusCode < 300;
        const newRetryCount = delivery.retryCount + 1;

        if (isSuccess) {
          await db
            .update(webhookDeliveries)
            .set({
              deliveryStatus: 'delivered',
              statusCode,
              responseBody,
              durationMs,
              attempt: attemptNum,
              nextRetryAt: null,
              retryCount: newRetryCount,
            })
            .where(eq(webhookDeliveries.id, delivery.id));

          await db
            .update(apiWebhooks)
            .set({
              failCount: 0,
              lastDeliveryAt: new Date(),
              lastDeliveryStatus: statusCode,
              updatedAt: new Date(),
            })
            .where(eq(apiWebhooks.id, delivery.webhookId));
        } else if (newRetryCount >= MAX_RETRIES) {
          // Exhausted all retries
          await db
            .update(webhookDeliveries)
            .set({
              deliveryStatus: 'exhausted',
              statusCode,
              responseBody,
              durationMs,
              attempt: attemptNum,
              nextRetryAt: null,
              retryCount: newRetryCount,
            })
            .where(eq(webhookDeliveries.id, delivery.id));

          await db
            .update(apiWebhooks)
            .set({
              failCount: sql`${apiWebhooks.failCount} + 1`,
              lastDeliveryAt: new Date(),
              lastDeliveryStatus: statusCode,
              updatedAt: new Date(),
            })
            .where(eq(apiWebhooks.id, delivery.webhookId));

          workerLogger.warn(
            `Webhook delivery #${delivery.id} exhausted after ${newRetryCount} retries`,
          );
        } else {
          // Schedule next retry with backoff
          const nextBackoff =
            RETRY_BACKOFFS_MS[newRetryCount] ?? RETRY_BACKOFFS_MS[RETRY_BACKOFFS_MS.length - 1];
          await db
            .update(webhookDeliveries)
            .set({
              deliveryStatus: 'pending',
              statusCode,
              responseBody,
              durationMs,
              attempt: attemptNum,
              nextRetryAt: new Date(Date.now() + addJitter(nextBackoff)),
              retryCount: newRetryCount,
            })
            .where(eq(webhookDeliveries.id, delivery.id));

          await db
            .update(apiWebhooks)
            .set({
              failCount: sql`${apiWebhooks.failCount} + 1`,
              lastDeliveryAt: new Date(),
              lastDeliveryStatus: statusCode,
              updatedAt: new Date(),
            })
            .where(eq(apiWebhooks.id, delivery.webhookId));
        }
      } catch (err) {
        // On error, reset status back to pending so the delivery is retried
        await db
          .update(webhookDeliveries)
          .set({ deliveryStatus: 'pending' })
          .where(eq(webhookDeliveries.id, delivery.id))
          .catch(() => {});
        workerLogger.error({ err, deliveryId: delivery.id }, 'Error processing webhook retry');
      }
    }
  } catch (err) {
    workerLogger.error({ err }, 'Error in webhook retry processor');
  }
}

/**
 * Start the DB-backed webhook retry processor.
 * Polls every 30 seconds for pending retries.
 */
export function startRetryProcessor(): void {
  if (retryInterval) return; // already running
  // One run at a time: a slow receiver must not let runs pile up every 30 s.
  let running = false;
  retryInterval = setInterval(() => {
    if (running) return;
    running = true;
    processRetryQueue().finally(() => {
      running = false;
    });
  }, 30_000);
  retryInterval.unref(); // don't keep the process alive just for retries
  workerLogger.info('Webhook retry processor started (30s interval)');
}

/**
 * Stop the retry processor (for graceful shutdown).
 */
export function stopRetryProcessor(): void {
  if (retryInterval) {
    clearInterval(retryInterval);
    retryInterval = null;
    workerLogger.info('Webhook retry processor stopped');
  }
}

/**
 * Trigger webhook delivery for a completed report (fire-and-forget).
 * Called from the analysis worker after a report completes.
 */
export async function triggerReportCompletedWebhook(
  apiKeyId: string,
  reportId: string,
  url: string,
  scope: string,
  scores: { overall?: number; content_score?: number; crawlability_score?: number },
): Promise<void> {
  try {
    const webhook = await getWebhook(apiKeyId);
    if (!webhook || !webhook.active) return;

    // Check if this webhook subscribes to report.completed
    if (!webhook.events.includes('report.completed')) return;

    const payload = {
      event: 'report.completed',
      reportId,
      url,
      scope,
      scores: {
        overall: scores.overall ?? null,
        content: scores.content_score ?? null,
        crawlability: scores.crawlability_score ?? null,
      },
      reportUrl: `https://genready.ai/api/v1/reports/${reportId}`,
      timestamp: new Date().toISOString(),
    };

    // Fire and forget — don't await
    deliverWebhook(webhook.id, 'report.completed', payload).catch((err) => {
      workerLogger.error({ err }, `Failed to deliver webhook for report ${reportId}`);
    });
  } catch (err) {
    workerLogger.error({ err }, `Failed to trigger webhook for report ${reportId}`);
  }
}

/**
 * Trigger webhook delivery for a failed report (fire-and-forget).
 */
export async function triggerReportFailedWebhook(
  apiKeyId: string,
  reportId: string,
  url: string,
  scope: string,
  errorMessage: string,
): Promise<void> {
  try {
    const webhook = await getWebhook(apiKeyId);
    if (!webhook || !webhook.active) return;
    if (!webhook.events.includes('report.failed')) return;

    const payload = {
      event: 'report.failed',
      reportId,
      url,
      scope,
      error: errorMessage,
      timestamp: new Date().toISOString(),
    };

    deliverWebhook(webhook.id, 'report.failed', payload).catch((err) => {
      workerLogger.error({ err }, `Failed to deliver failure webhook for report ${reportId}`);
    });
  } catch (err) {
    workerLogger.error({ err }, `Failed to trigger failure webhook for report ${reportId}`);
  }
}

/**
 * Notify webhook subscribers that a report failed.
 * No-op unless the report was created via the API (finalScores.apiKeyId present).
 */
export async function notifyReportFailed(
  reportId: string,
  url: string,
  finalScores: Record<string, any> | null | undefined,
  errorMessage: string,
): Promise<void> {
  const apiKeyId = finalScores?.apiKeyId;
  if (!apiKeyId) return;
  await triggerReportFailedWebhook(
    apiKeyId,
    reportId,
    url,
    finalScores?.apiScope || 'full',
    errorMessage,
  );
}

/**
 * Notify webhook subscribers that a report completed.
 * No-op unless the report was created via the API (finalScores.apiKeyId present).
 * Called from the analysis worker after the final status write.
 */
export async function notifyReportCompleted(
  reportId: string,
  url: string,
  finalScores: Record<string, any> | null | undefined,
): Promise<void> {
  const apiKeyId = finalScores?.apiKeyId;
  if (!apiKeyId) return;

  await triggerReportCompletedWebhook(apiKeyId, reportId, url, finalScores?.apiScope || 'full', {
    overall: finalScores?.overall,
    content_score: finalScores?.content_score,
    crawlability_score: finalScores?.crawlability_score,
  });
}

/**
 * Tell a subscriber that fixes they had confirmed have come undone.
 *
 * One delivery per scan rather than one per finding: a template change can
 * regress fifty pages at once, and fifty identical alerts is noise.
 */
export async function notifyFindingsRegressed(
  apiKeyId: string | undefined,
  reportId: string,
  url: string,
  regressed: { id: string; ruleId: string; metric: string; severity: string }[],
  kind: 'report' | 'site_analysis' = 'report',
): Promise<void> {
  if (!apiKeyId || regressed.length === 0) return;

  try {
    const webhook = await getWebhook(apiKeyId);
    if (!webhook || !webhook.active) return;
    if (!webhook.events.includes('finding.regressed')) return;

    // A site run and a page report both regress findings, but a subscriber
    // needs to know which it is looking at, and the two ids address different
    // endpoints.
    const source =
      kind === 'site_analysis'
        ? {
            siteAnalysisId: reportId,
            reportUrl: `https://genready.ai/api/v1/site-analyses/${reportId}/fix-plan`,
          }
        : { reportId, reportUrl: `https://genready.ai/api/v1/reports/${reportId}` };

    const payload = {
      event: 'finding.regressed',
      scope: kind,
      ...source,
      url,
      count: regressed.length,
      findings: regressed.map((f) => ({
        id: f.id,
        ruleId: f.ruleId,
        metric: f.metric,
        severity: f.severity,
      })),
      timestamp: new Date().toISOString(),
    };

    deliverWebhook(webhook.id, 'finding.regressed', payload).catch((err) => {
      workerLogger.error({ err }, `Failed to deliver regression webhook for report ${reportId}`);
    });
  } catch (err) {
    workerLogger.error({ err }, 'Failed to trigger finding.regressed webhook');
  }
}

/**
 * Send a test delivery to verify the webhook endpoint.
 */
export async function sendTestWebhook(
  webhookId: string,
  userId: string,
): Promise<{
  success: boolean;
  statusCode: number | null;
  durationMs: number;
  responseBody: string | null;
}> {
  const webhook = await getWebhookById(webhookId);
  if (!webhook || webhook.userId !== userId) {
    throw new Error('Webhook not found');
  }

  // Re-validate at delivery time: DNS may have been re-pointed at a private
  // address since registration (rebinding). Residual TOCTOU between this
  // resolve and the fetch below remains — full mitigation would require a
  // custom undici dispatcher that pins the resolved IP (follow-up).
  const revalidation = await validateURL(webhook.url);
  if (!revalidation.isValid) {
    return {
      success: false,
      statusCode: null,
      durationMs: 0,
      responseBody: `Delivery blocked: ${revalidation.error || 'URL failed safety validation'}`,
    };
  }

  const payload = {
    event: 'test',
    reportId: '00000000-0000-0000-0000-000000000000',
    url: 'https://example.com',
    scope: 'full',
    scores: {
      overall: 78,
      content: 71,
      crawlability: 85,
    },
    reportUrl: 'https://genready.ai/api/v1/reports/00000000-0000-0000-0000-000000000000',
    timestamp: new Date().toISOString(),
    test: true,
  };

  const payloadJson = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();

  // Decrypt secret from DB before computing HMAC
  const plaintextSecret = decryptSecret(webhook.secret);

  // HMAC-SHA256 signature (includes timestamp to prevent replay attacks)
  const signedPayload = `${timestamp}.${payloadJson}`;
  const signature = createHmac('sha256', plaintextSecret).update(signedPayload).digest('hex');

  const deliveryId = `whd_test_${Date.now()}`;
  const startTime = Date.now();
  let statusCode: number | null = null;
  let responseBody: string | null = null;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

    const response = await fetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GenReady-Signature': `sha256=${signature}`,
        'X-GenReady-Event': 'test',
        'X-GenReady-Delivery': deliveryId,
        'X-GenReady-Timestamp': timestamp,
        'User-Agent': 'GenReady-Webhook/1.0',
      },
      body: payloadJson,
      signal: controller.signal,
      redirect: 'manual',
    });

    clearTimeout(timeoutId);
    statusCode = response.status;
    responseBody = await readReceiverReply(response, startTime);
  } catch (err) {
    responseBody = err instanceof Error ? err.message.slice(0, 1000) : 'Unknown error';
  }

  const durationMs = Date.now() - startTime;

  // Log the test delivery
  await db
    .insert(webhookDeliveries)
    .values({
      webhookId,
      event: 'test',
      payload: payload as any,
      statusCode,
      responseBody,
      attempt: 1,
      durationMs,
    })
    .catch(() => {
      /* fire-and-forget */
    });

  const success = statusCode !== null && statusCode >= 200 && statusCode < 300;

  return { success, statusCode, durationMs, responseBody };
}

/**
 * Get delivery log for a webhook.
 */
export async function getWebhookDeliveries(
  webhookId: string,
  userId: string,
  limit: number = 20,
  offset: number = 0,
): Promise<{ deliveries: (typeof webhookDeliveries.$inferSelect)[]; total: number }> {
  // Verify ownership
  const webhook = await getWebhookById(webhookId);
  if (!webhook || webhook.userId !== userId) {
    throw new Error('Webhook not found');
  }

  const [countResult] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, webhookId));

  const total = countResult?.count ?? 0;

  const deliveries = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, webhookId))
    .orderBy(desc(webhookDeliveries.deliveredAt))
    .limit(limit)
    .offset(offset);

  return { deliveries, total };
}
