import { pool, db } from '../db';
import { scheduledScans } from '@shared/schemas/scheduledScans';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { domains } from '@shared/schemas/domains';
import { storage } from '../storage';
import { runAnalysisJobAndWait } from '../workers/analysisWorker';
import { computeNextRunAt, type Cadence } from '../services/scheduledScanUtils';
import {
  sendScheduledScanCompletedEmail,
  sendScheduledScanFailedEmail,
} from '../services/emailNotifications';
import { resolveEffectivePlan } from '../services/usageService';
import { findSameSite } from '../services/domainService';
import { reportOutcome } from '../utils/reportOutcome';
import { getPlanLimits, hasFeature } from '@shared/plans';

const POLL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const BATCH_SIZE = 20;

async function processScheduledScans(): Promise<void> {
  const client = await pool.connect();
  let rowsWithNextRun: Array<{
    id: string;
    user_id: string;
    url: string;
    cadence: string;
    email_notify: boolean;
    next_run_at: Date;
    claimed_next_run_at: Date; // computed and committed inside the transaction
  }> = [];

  try {
    await client.query('BEGIN');

    const result = await client.query<{
      id: string;
      user_id: string;
      url: string;
      cadence: string;
      email_notify: boolean;
      next_run_at: Date;
    }>(
      `SELECT id, user_id, url, cadence, email_notify, next_run_at
       FROM scheduled_scans
       WHERE next_run_at <= NOW() AND enabled = true
       ORDER BY next_run_at ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [BATCH_SIZE],
    );

    if (result.rows.length > 0) {
      const claimTime = new Date();
      // Compute nextRunAt for each row and advance it inside the transaction
      // so no other instance can claim these rows after COMMIT releases the locks.
      const ids: string[] = [];
      const nextRunAts: Date[] = [];
      rowsWithNextRun = result.rows.map((row) => {
        const claimed_next_run_at = computeNextRunAt(row.cadence as Cadence, claimTime);
        ids.push(row.id);
        nextRunAts.push(claimed_next_run_at);
        return { ...row, claimed_next_run_at };
      });

      // Batch UPDATE — one query for all claimed rows
      await client.query(
        `UPDATE scheduled_scans
         SET next_run_at = v.next_run_at::timestamptz, updated_at = NOW()
         FROM (SELECT unnest($1::uuid[]) AS id, unnest($2::timestamptz[]) AS next_run_at) AS v
         WHERE scheduled_scans.id = v.id`,
        [ids, nextRunAts],
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[scheduled-scans] Error during poll:', (err as Error).message);
    return;
  } finally {
    client.release();
  }

  if (rowsWithNextRun.length === 0) return;

  console.log(`[scheduled-scans] Processing ${rowsWithNextRun.length} due scan(s)`);

  for (const row of rowsWithNextRun) {
    await processSingleScan(row);
  }
}

/** True when the URL is on a paused site of the user. A URL that is not a valid host is not. */
async function isOnPausedSite(userId: string, url: string): Promise<boolean> {
  const paused = await db
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(
      and(eq(domains.userId, userId), isNull(domains.archivedAt), isNotNull(domains.pausedAt)),
    );
  try {
    return findSameSite(paused, url).match !== undefined;
  } catch {
    return false;
  }
}

/** The email after a scan: the score, or the reason of a failed scan. A cancelled scan gets none. */
async function sendResultEmail(
  to: string,
  row: { id: string; url: string },
  reportId: string,
): Promise<void> {
  const report = await storage.getAnalysisReport(reportId);
  if (!report) return;
  const outcome = reportOutcome(report);
  if (outcome.kind === 'complete') {
    await sendScheduledScanCompletedEmail({
      to,
      url: row.url,
      overall: (report.finalScores as Record<string, number> | null)?.overall,
      reportId,
      scheduledScanId: row.id,
    });
  } else if (outcome.kind === 'ended' && outcome.status === 'failed') {
    await sendScheduledScanFailedEmail({ to, url: row.url, reason: outcome.message, reportId });
  }
}

async function processSingleScan(row: {
  id: string;
  user_id: string;
  url: string;
  cadence: string;
  email_notify: boolean;
  next_run_at: Date;
  claimed_next_run_at: Date;
}): Promise<void> {
  const now = new Date();

  try {
    // The plan is checked when a schedule is created, and again here: a
    // customer who downgrades keeps the rows but not the scans. Skipping
    // (not deleting) lets the schedule run again after an upgrade.
    const user = await storage.getUser(row.user_id);
    const plan = user ? resolveEffectivePlan(user.plan, user.role) : null;
    if (!user || !plan || !hasFeature(plan, 'monitoring.recurring')) {
      console.log(`[scheduled-scans] Skipped ${row.id}: plan has no recurring monitoring`);
      return;
    }
    // A downgrade keeps the rows too: only the oldest schedules up to the
    // plan's slot count run (audit run-3).
    const slots = getPlanLimits(plan).scheduledScans;
    if (slots !== null) {
      const inSlots = await db
        .select({ id: scheduledScans.id })
        .from(scheduledScans)
        .where(eq(scheduledScans.userId, row.user_id))
        .orderBy(asc(scheduledScans.createdAt), asc(scheduledScans.id))
        .limit(slots);
      if (!inSlots.some((s) => s.id === row.id)) {
        console.log(`[scheduled-scans] Skipped ${row.id}: beyond the plan's ${slots} slots`);
        return;
      }
    }

    // A site over the plan limit is paused and does no paid work. The row
    // stays, so the schedule runs again when the site is active.
    if (await isOnPausedSite(row.user_id, row.url)) {
      console.log(`[scheduled-scans] Skipped ${row.id}: site paused`);
      return;
    }

    const report = await storage.createAnalysisReport({ userId: row.user_id, url: row.url });
    const reportId = report.id;

    await runAnalysisJobAndWait(reportId, { skipScreenshot: true, regressionEmail: true });

    // next_run_at was already advanced in the claim transaction;
    // just record the actual run time and the report.
    await db
      .update(scheduledScans)
      .set({
        lastRunAt: now,
        lastReportId: reportId,
        updatedAt: now,
      })
      .where(eq(scheduledScans.id, row.id));

    if (row.email_notify && user.email) {
      await sendResultEmail(user.email, row, reportId);
    }
  } catch (err) {
    console.error(
      `[scheduled-scans] Scan failed for ${row.url} (scheduled_scan=${row.id}):`,
      (err as Error).message,
    );

    // next_run_at already advanced; just record the run time.
    await db
      .update(scheduledScans)
      .set({ lastRunAt: now, updatedAt: now })
      .where(eq(scheduledScans.id, row.id))
      .catch((updateErr) =>
        console.error('[scheduled-scans] Failed to record lastRunAt after error:', updateErr),
      );
  }
}

let isRunning = false;

async function runWithGuard(): Promise<void> {
  if (isRunning) {
    console.log('[scheduled-scans] Previous run still in progress — skipping tick');
    return;
  }
  isRunning = true;
  try {
    await processScheduledScans();
  } finally {
    isRunning = false;
  }
}

// Exported for testing only
export { processScheduledScans, runWithGuard };

export function startScheduledScansJob(): NodeJS.Timeout {
  // Run immediately on startup to catch any scans that fired while the server was down
  void runWithGuard().catch((err) => console.error('[scheduled-scans] Startup run failed:', err));

  return setInterval(() => {
    void runWithGuard().catch((err) =>
      console.error('[scheduled-scans] Scheduled run failed:', err),
    );
  }, POLL_INTERVAL_MS);
}
