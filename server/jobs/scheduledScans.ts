import { pool, db } from '../db';
import { scheduledScans } from '@shared/schemas/scheduledScans';
import { eq } from 'drizzle-orm';
import { storage } from '../storage';
import { runAnalysisJobAndWait } from '../workers/analysisWorker';
import { computeNextRunAt, type Cadence } from '../services/scheduledScanUtils';
import { sendScheduledScanCompletedEmail } from '../services/emailNotifications';

const POLL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const BATCH_SIZE = 20;

async function processScheduledScans(): Promise<void> {
  const client = await pool.connect();
  let rows: Array<{
    id: string;
    user_id: string;
    url: string;
    cadence: string;
    email_notify: boolean;
    next_run_at: Date;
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

    await client.query('COMMIT');
    rows = result.rows;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[scheduled-scans] Error during poll:', (err as Error).message);
    return;
  } finally {
    // Release BEFORE processing so the lock is not held during slow analysis work
    client.release();
  }

  if (rows.length === 0) return;

  console.log(`[scheduled-scans] Processing ${rows.length} due scan(s)`);

  for (const row of rows) {
    await processSingleScan(row);
  }
}

async function processSingleScan(row: {
  id: string;
  user_id: string;
  url: string;
  cadence: string;
  email_notify: boolean;
  next_run_at: Date;
}): Promise<void> {
  const now = new Date();

  try {
    // Create and run the analysis report
    const report = await storage.createAnalysisReport({ userId: row.user_id, url: row.url });
    const reportId = report.id;

    await runAnalysisJobAndWait(reportId, { skipScreenshot: true });

    // Advance schedule — success path
    const nextRunAt = computeNextRunAt(row.cadence as Cadence, now);
    await db
      .update(scheduledScans)
      .set({
        lastRunAt: now,
        lastReportId: reportId,
        nextRunAt,
        updatedAt: now,
      })
      .where(eq(scheduledScans.id, row.id));

    // Send email notification if opted in
    if (row.email_notify) {
      const user = await storage.getUser(row.user_id);
      if (user?.email) {
        const freshReport = await storage.getAnalysisReport(reportId);
        const overall = (freshReport?.finalScores as Record<string, number> | null)?.overall;
        await sendScheduledScanCompletedEmail({
          to: user.email,
          url: row.url,
          overall,
          reportId,
          scheduledScanId: row.id,
        });
      }
    }
  } catch (err) {
    console.error(
      `[scheduled-scans] Scan failed for ${row.url} (scheduled_scan=${row.id}):`,
      (err as Error).message,
    );

    // Always advance nextRunAt even on failure to prevent an infinite retry storm
    const nextRunAt = computeNextRunAt(row.cadence as Cadence, now);
    await db
      .update(scheduledScans)
      .set({ lastRunAt: now, nextRunAt, updatedAt: now })
      .where(eq(scheduledScans.id, row.id))
      .catch((updateErr) =>
        console.error('[scheduled-scans] Failed to advance nextRunAt after error:', updateErr),
      );
  }
}

export function startScheduledScansJob(): NodeJS.Timeout {
  // Run immediately on startup to catch any scans that fired while the server was down
  void processScheduledScans().catch((err) =>
    console.error('[scheduled-scans] Startup run failed:', err),
  );

  return setInterval(() => {
    void processScheduledScans().catch((err) =>
      console.error('[scheduled-scans] Scheduled run failed:', err),
    );
  }, POLL_INTERVAL_MS);
}
