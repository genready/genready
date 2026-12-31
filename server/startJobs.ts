import { isSelfHosted } from './selfHost/mode';

/**
 * The work that a server does by itself from its start: it reads and writes
 * the database without a request.
 *
 * The build starts a second server on the same database to render the pages
 * (scripts/prerender.cjs, PRERENDER_SERVER=1). The live server runs these jobs
 * already, and a scan or a site run of the live server looks interrupted to
 * the second one. So that server starts none of them.
 */
async function createDefaultPrompts(): Promise<void> {
  try {
    const { storage } = await import('./storage');
    const { ensureDefaultPrompts } = await import('./services/ai/defaultPrompts');
    for (const name of await ensureDefaultPrompts(storage)) {
      console.log(`Created default ${name} prompt`);
    }
  } catch (error) {
    console.warn('Default AI prompts failed (non-fatal):', (error as Error).message);
  }
}

/** `hasDatabase`: the database answered at the start. */
export async function startJobs(hasDatabase: boolean): Promise<void> {
  if (process.env.PRERENDER_SERVER === '1') {
    console.log('[startup] Server for prerendering: no start jobs');
    return;
  }
  // The default AI prompts that this database does not have yet
  if (hasDatabase) await createDefaultPrompts();

  // Clean up stale reports stuck in 'processing' from a previous crashed instance
  try {
    const { cleanupStaleReports, startQueuedAnalyses } = await import('./workers/analysisWorker');
    await cleanupStaleReports();
    // Scans queued before a restart used to wait until some other job ended.
    void startQueuedAnalyses();
  } catch (err) {
    console.warn('[startup] Stale report cleanup failed (non-fatal):', err);
  }

  // Start scheduled cleanup for expired sessions and tokens
  const { startCleanupScheduler } = await import('./cleanup');
  startCleanupScheduler();

  // Start verification recheck for registered domains
  const { startVerificationRecheckSchedule } = await import('./jobs/verificationRecheck');
  startVerificationRecheckSchedule();

  // Delete plugin-made accounts that nobody claimed in 30 days. Runs whether
  // or not the WordPress onboarding routes are on: the email promises it.
  const { startUnclaimedAccountCleanupSchedule } = await import('./jobs/unclaimedAccountCleanup');
  startUnclaimedAccountCleanupSchedule();

  // One email each Monday with the numbers of the week, for the operator of the cloud
  if (!isSelfHosted()) {
    const { startWeeklySummarySchedule } = await import('./jobs/weeklySummary');
    startWeeklySummarySchedule();
  }

  // Start scheduled page scan polling job
  const { startScheduledScansJob } = await import('./jobs/scheduledScans');
  startScheduledScansJob();

  // Daily Search Console history for paid plans (does nothing when Google is not configured)
  const { startSearchConsoleSyncJob } = await import('./jobs/searchConsoleSync');
  startSearchConsoleSyncJob();

  // Nightly AI bot visits from Cloudflare (does nothing unless the OAuth client is set and CLOUDFLARE_ANALYTICS_ENABLED=1)
  const { startCloudflareSyncJob } = await import('./jobs/cloudflareSync');
  startCloudflareSyncJob();

  // AI visibility tracking (does nothing unless AI_TRACKING_ENABLED=1, CLORO_API_KEY is set and AI_TRACKING_WORKER is inline)
  const { startAiTrackingJob } = await import('./jobs/aiTracking');
  startAiTrackingJob();

  // Resume site analyses orphaned by a previous process restart (PM2 fork
  // mode, single instance, so this runs exactly once per boot).
  try {
    const { startResumeInterruptedAnalyses } = await import('./jobs/resumeInterruptedAnalyses');
    startResumeInterruptedAnalyses();
  } catch (err) {
    console.warn('[startup] Resume interrupted analyses failed to start (non-fatal):', err);
  }

  // Start the webhook retry processor (uses FOR UPDATE SKIP LOCKED —
  // safe to run on every pm2 cluster instance)
  const { startRetryProcessor } = await import('./services/webhookService');
  startRetryProcessor();
}
