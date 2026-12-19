/** Which sites are due, and the build of the weekly gap list of one site (phase 3b). */
import { pool } from '../../db';
import { GAP_LIST_SIZE, GAP_MODEL_TOP, GAP_WINDOW_DAYS } from '../../../shared/aiGaps';
import { weekStartOf } from '../aiTracking/analysis';
import { createTrackingLlm, type TrackingLlm } from '../aiTracking/llm';
import { errorLabel, hasTracking } from '../aiTracking/queue';
import { addDays, todayUtc } from '../aiTracking/schedule';
import { inTransaction } from '../aiTracking/transaction';
import {
  applyOwnSite,
  groupCandidates,
  readAnswerFacts,
  readCitedRows,
  type Candidate,
} from './candidates';
import { classifyPlaces } from './classify';

/** One build can take minutes for the model, and the paid tracking steps run before it. */
export const MAX_SITES_PER_TICK = 3;
/** A site whose build failed waits this long, so a few broken sites do not take every tick. */
const RETRY_AFTER_MS = 60 * 60_000;

/** Failed builds by domain id: the time of the next try. Safe to lose: the site is tried again. */
const failedUntil = new Map<string, number>();

/** Tests only. */
export function resetGapBuildState(): void {
  failedUntil.clear();
}

interface DueRow {
  domain_id: string;
  hostname: string;
  plan: string | null;
  role: string;
}

/**
 * Sites that need the list of this week: active profile, verified, not archived,
 * a plan with tracking, one done `track` run in the window, no open `track` run,
 * and no build of this week. Sites that were never built first, then the one that
 * waited longest. The owner check is in code, so the limit is applied after it.
 */
export async function sitesDue(
  now: Date,
  limit: number,
): Promise<{ domainId: string; hostname: string }[]> {
  const windowStart = addDays(todayUtc(now), -GAP_WINDOW_DAYS);
  const { rows } = await pool.query<DueRow>(
    `SELECT d.id AS domain_id, d.hostname, u.plan, u.role
       FROM ai_tracking_profiles p
       JOIN domains d ON d.id = p.domain_id
       JOIN users u ON u.id = d.user_id
      WHERE p.status = 'active' AND d.verification_status = 'verified' AND d.archived_at IS NULL
        AND d.paused_at IS NULL
        AND EXISTS (
          SELECT 1 FROM ai_tracking_runs r
           WHERE r.domain_id = d.id AND r.kind = 'track' AND r.status = 'done'
             AND r.run_date > $2::date)
        AND NOT EXISTS (
          SELECT 1 FROM ai_tracking_runs r
           WHERE r.domain_id = d.id AND r.kind = 'track'
             AND r.status IN ('pending', 'submitted'))
        AND NOT EXISTS (
          SELECT 1 FROM ai_gap_builds b WHERE b.domain_id = d.id AND b.week_start = $1::date)
      ORDER BY (SELECT MAX(b.built_at) FROM ai_gap_builds b WHERE b.domain_id = d.id) ASC NULLS FIRST,
               d.id`,
    [weekStartOf(now), windowStart],
  );
  return rows
    .filter((row) => hasTracking(row))
    .slice(0, limit)
    .map((row) => ({ domainId: row.domain_id, hostname: row.hostname }));
}

async function readBrandNames(domainId: string): Promise<string[]> {
  const { rows } = await pool.query<{ brand_names: string[] | null }>(
    'SELECT brand_names FROM ai_tracking_profiles WHERE domain_id = $1',
    [domainId],
  );
  return rows[0]?.brand_names ?? [];
}

const COLUMNS_PER_PLACE = 9;

/** Replaces the rows of the week and writes the build row, in one transaction. */
async function storeWeek(
  domainId: string,
  weekStart: string,
  list: readonly Candidate[],
  now: Date,
): Promise<void> {
  await inTransaction(async (client) => {
    await client.query('DELETE FROM ai_gap_weeks WHERE domain_id = $1 AND week_start = $2', [
      domainId,
      weekStart,
    ]);
    if (list.length > 0) {
      const params: unknown[] = [];
      const tuples = list.map((place, index) => {
        params.push(
          domainId,
          weekStart,
          place.placeKey,
          place.kind,
          index + 1,
          place.answers,
          place.promptIds,
          place.exampleUrls,
          place.title,
        );
        const n = index * COLUMNS_PER_PLACE;
        return `($${n + 1}, $${n + 2}::date, $${n + 3}, $${n + 4}, $${n + 5}, $${n + 6}, $${n + 7}::uuid[], $${n + 8}::text[], $${n + 9})`;
      });
      await client.query(
        `INSERT INTO ai_gap_weeks
           (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls, title)
         VALUES ${tuples.join(', ')}`,
        params,
      );
    }
    await client.query(
      `INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (domain_id, week_start)
       DO UPDATE SET built_at = EXCLUDED.built_at, places = EXCLUDED.places`,
      [domainId, weekStart, now, list.length],
    );
  });
}

/**
 * Builds and stores the list of the week of `now` for one site. Reads the window,
 * groups, takes the top 30, reads the answer facts of those only, finds the own
 * site, lets the model check the places (skipped without an `llm`), keeps the top
 * 20. An empty list is stored too: the build row says that the week is done.
 * Returns the number of places.
 */
export async function buildWeek(
  domainId: string,
  hostname: string,
  llm: TrackingLlm | null,
  now: Date,
): Promise<number> {
  const rows = await readCitedRows(domainId, now);
  const top = groupCandidates(rows, hostname).slice(0, GAP_MODEL_TOP);
  const runIds = [...new Set(top.flatMap((candidate) => candidate.citingRunIds))];
  const facts = await readAnswerFacts(runIds);
  const checked = applyOwnSite(top, facts);
  const classified = llm
    ? await classifyPlaces(llm, checked, await readBrandNames(domainId), now)
    : checked;
  const list = classified.slice(0, GAP_LIST_SIZE);
  await storeWeek(domainId, weekStartOf(now), list, now);
  return list.length;
}

/**
 * The step of the tracking tick: builds the lists that are due, at most 3 sites,
 * one after the other. A failed site is logged with an error label and does not stop
 * the next one. Returns the number of lists that were built.
 */
export async function buildDueGapLists(now: Date): Promise<number> {
  const time = now.getTime();
  for (const [domainId, retryAt] of failedUntil) if (retryAt <= time) failedUntil.delete(domainId);
  // Ask for the sites that wait for a retry too, so they do not take the places of the others.
  const due = await sitesDue(now, MAX_SITES_PER_TICK + failedUntil.size);
  const sites = due.filter((site) => !failedUntil.has(site.domainId)).slice(0, MAX_SITES_PER_TICK);
  if (sites.length === 0) return 0;
  const llm = createTrackingLlm();
  let built = 0;
  for (const site of sites) {
    try {
      await buildWeek(site.domainId, site.hostname, llm, now);
      built += 1;
    } catch (err) {
      failedUntil.set(site.domainId, time + RETRY_AFTER_MS);
      console.error(`[ai-gaps] the list of domain ${site.domainId} failed: ${errorLabel(err)}`);
    }
  }
  if (built > 0) console.warn(`[ai-gaps] built ${built} list(s)`);
  return built;
}
