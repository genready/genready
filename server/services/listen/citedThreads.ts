/** The Reddit threads that AI answers cite for a site over the last 28 days (phase 3d). */
import { pool } from '../../db';
import { GAP_WINDOW_DAYS } from '../../../shared/aiGaps';
import { redditThreadKey } from '../../../shared/listen';
import { addDays, todayUtc } from '../aiTracking/schedule';

/**
 * Thread keys from the done `track` runs of the non-branded prompts whose answer does not name
 * the brand. `answers` counts the answers that cite the thread. Most answers first, then by URL.
 * Day TODAY-27 is in the window, TODAY-28 is out (as the gap list of 3b).
 */
export async function citedRedditThreads(
  domainId: string,
  now: Date,
  limit: number,
): Promise<{ url: string; answers: number }[]> {
  const after = addDays(todayUtc(now), -GAP_WINDOW_DAYS);
  const { rows } = await pool.query<{ url: string; run_id: string }>(
    `SELECT DISTINCT u.url, r.id AS run_id
       FROM ai_tracking_runs r
       JOIN ai_tracking_prompts p ON p.id = r.prompt_id
       JOIN ai_answer_sources s ON s.run_id = r.id
       JOIN ai_source_urls u ON u.id = s.source_url_id
      WHERE r.domain_id = $1
        AND r.kind = 'track'
        AND r.status = 'done'
        AND r.mentioned IS NOT TRUE
        AND p.branded = FALSE
        AND r.run_date > $2::date
        AND (u.host = 'reddit.com' OR u.host LIKE '%.reddit.com')`,
    [domainId, after],
  );
  const runsOfThread = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = redditThreadKey(row.url);
    if (!key) continue;
    const runs = runsOfThread.get(key) ?? new Set<string>();
    runs.add(row.run_id);
    runsOfThread.set(key, runs);
  }
  return [...runsOfThread]
    .map(([url, runs]) => ({ url, answers: runs.size }))
    .sort((a, b) => b.answers - a.answers || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
    .slice(0, Math.max(0, limit));
}
