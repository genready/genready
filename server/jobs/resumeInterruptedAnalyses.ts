import { db } from '../db';
import { inArray } from 'drizzle-orm';
import { siteAnalyses, type SiteAnalysis } from '@shared/schemas/domains';
import { resumeSiteAnalysis } from '../workers/siteAnalysisWorker';

// The worker runs in-process with an in-memory queue (CONCURRENT_PER_DOMAIN
// page workers). When PM2 restarts the process mid-run, any analysis left in
// 'analyzing' is orphaned: its 'running' page rows never finish and its
// 'pending' rows never get picked up, with nothing logging an error because
// the process was killed rather than failing. resumeSiteAnalysis() already
// reclaims those rows and continues -- this job is what actually calls it on
// startup, since restarts happen unattended via a health-check watchdog.

// A run stranded within this window is almost certainly just "the server
// restarted" -- exactly the case resumeSiteAnalysis() exists to fix. Past
// it, auto-resuming stops being a safe default: the run could reflect a
// domain that's been crash-looping, or one nobody is waiting on anymore, and
// silently springing it back to life would start spending money on LLM
// calls the user isn't expecting. 24 hours comfortably covers "restarted
// overnight" while drawing a firm line before "stuck for days."
export const STALE_ANALYZING_CUTOFF_MS = 24 * 60 * 60 * 1000;

// resumeSiteAnalysis() returns immediately after firing `void run(...)`,
// which spins up CONCURRENT_PER_DOMAIN (3) parallel page workers, each
// making an LLM call. Resuming N analyses at once means N x 3 concurrent
// LLM calls on the single fork-mode process that also serves live customer
// traffic. Cap it small; anything past the cap is left exactly as it is
// ('analyzing') and will be picked up -- and re-evaluated against the
// staleness cutoff -- on a later boot.
export const MAX_RESUME_PER_STARTUP = 3;

export const INTERRUPTED_ANALYZING_MESSAGE =
  'This analysis was interrupted by a server restart and has been stranded too long to resume automatically. Please start a new analysis.';

export const INTERRUPTED_DISCOVERY_MESSAGE =
  'Discovery was interrupted by a server restart before it could finish. Please try again.';

export interface ResumeInterruptedAnalysesSummary {
  resumed: number;
  markedFailed: number;
  deferred: number;
}

function startedAtMs(row: SiteAnalysis): number {
  return new Date(row.startedAt ?? row.createdAt).getTime();
}

export async function resumeInterruptedAnalyses(): Promise<ResumeInterruptedAnalysesSummary> {
  const inFlight = await db
    .select()
    .from(siteAnalyses)
    .where(inArray(siteAnalyses.status, ['analyzing', 'discovering']));

  const summary: ResumeInterruptedAnalysesSummary = { resumed: 0, markedFailed: 0, deferred: 0 };

  // 'discovering' is a single in-memory pass with no persisted, resumable
  // queue (see runDiscovery in siteAnalysisService.ts) -- there is nothing
  // to pick back up, so every interrupted discovery is a loss regardless of
  // how recently it started.
  const discovering = inFlight.filter((r) => r.status === 'discovering');
  if (discovering.length > 0) {
    await db
      .update(siteAnalyses)
      .set({ status: 'failed', errorMessage: INTERRUPTED_DISCOVERY_MESSAGE })
      .where(
        inArray(
          siteAnalyses.id,
          discovering.map((r) => r.id),
        ),
      );
    summary.markedFailed += discovering.length;
  }

  const analyzing = inFlight.filter((r) => r.status === 'analyzing');
  const now = Date.now();
  const stale = analyzing.filter((r) => now - startedAtMs(r) > STALE_ANALYZING_CUTOFF_MS);
  const recent = analyzing.filter((r) => now - startedAtMs(r) <= STALE_ANALYZING_CUTOFF_MS);

  if (stale.length > 0) {
    await db
      .update(siteAnalyses)
      .set({ status: 'failed', errorMessage: INTERRUPTED_ANALYZING_MESSAGE })
      .where(
        inArray(
          siteAnalyses.id,
          stale.map((r) => r.id),
        ),
      );
    summary.markedFailed += stale.length;
  }

  // Most-recent-first: whatever's freshest is most likely to be the run
  // someone is actively waiting on right now.
  const byRecency = [...recent].sort((a, b) => startedAtMs(b) - startedAtMs(a));
  const toResume = byRecency.slice(0, MAX_RESUME_PER_STARTUP);
  const toDefer = byRecency.slice(MAX_RESUME_PER_STARTUP);

  for (const r of toResume) {
    await resumeSiteAnalysis(r.id);
    summary.resumed++;
  }

  if (toDefer.length > 0) {
    console.warn(
      `[resume-interrupted-analyses] deferring ${toDefer.length} interrupted analysis(es) to a later boot: ${toDefer.map((r) => r.id).join(', ')}`,
    );
  }
  summary.deferred = toDefer.length;

  console.log(
    `[resume-interrupted-analyses] resumed=${summary.resumed} markedFailed=${summary.markedFailed} deferred=${summary.deferred}`,
  );

  return summary;
}

export function startResumeInterruptedAnalyses(): void {
  void resumeInterruptedAnalyses().catch((err) =>
    console.error('[resume-interrupted-analyses] startup run failed:', err),
  );
}
