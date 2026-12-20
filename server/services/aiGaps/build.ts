/** Which sites are due, and the build of the weekly gap list of one site (phase 3b). */
import { pool } from '../../db';
import { GAP_LIST_SIZE, GAP_MODEL_TOP, GAP_WINDOW_DAYS } from '../../../shared/aiGaps';
import { BUILD_WAIT_HOURS, type Selection } from '../../../shared/listen';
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
import { listenState } from '../listen/config';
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

const COLUMNS_PER_PLACE = 10;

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
          place.note ?? null,
        );
        const n = index * COLUMNS_PER_PLACE;
        return `($${n + 1}, $${n + 2}::date, $${n + 3}, $${n + 4}, $${n + 5}, $${n + 6}, $${n + 7}::uuid[], $${n + 8}::text[], $${n + 9}, $${n + 10})`;
      });
      await client.query(
        `INSERT INTO ai_gap_weeks
           (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls, title, note)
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

// --- Listen (phase 3d) -----------------------------------------------------------

/**
 * True while Listen collects for the week of this site and its job is younger than
 * BUILD_WAIT_HOURS: the list waits for the cards. An older job is failed by
 * expireJobs, and the list builds without cards.
 */
export async function listenBlocksBuild(
  domainId: string,
  weekStart: string,
  now: Date,
): Promise<boolean> {
  if (listenState() !== 'enabled') return false;
  const { rows } = await pool.query(
    `SELECT 1 FROM ai_listen_jobs
      WHERE domain_id = $1 AND week_start = $2::date
        AND status IN ('waiting', 'collecting') AND created_at > $3
      LIMIT 1`,
    [domainId, weekStart, new Date(now.getTime() - BUILD_WAIT_HOURS * 3_600_000)],
  );
  return rows.length > 0;
}

interface ListenPostRow {
  url: string;
  title: string | null;
  cited_answers: number;
}

/**
 * The Listen cards of the week, from the selection of the `done` job. A thread card has the
 * thread URL as its key, exactly as `ai_listen_posts.url` holds it. A thread without a stored
 * post is dropped. A skipped or failed job has no cards.
 */
export async function listenCards(domainId: string, weekStart: string): Promise<Candidate[]> {
  const { rows: jobs } = await pool.query<{ selection: Selection | null }>(
    `SELECT selection FROM ai_listen_jobs
      WHERE domain_id = $1 AND week_start = $2::date AND status = 'done'`,
    [domainId, weekStart],
  );
  const selection = jobs[0]?.selection;
  if (!selection) return [];
  const urls = selection.threads.map((thread) => thread.url);
  const posts = new Map<string, ListenPostRow>();
  if (urls.length > 0) {
    const { rows } = await pool.query<ListenPostRow>(
      `SELECT url, title, cited_answers FROM ai_listen_posts
        WHERE domain_id = $1 AND week_start = $2::date AND url = ANY($3::text[])`,
      [domainId, weekStart, urls],
    );
    for (const row of rows) posts.set(row.url, row);
  }
  const cards: Candidate[] = [];
  for (const thread of selection.threads) {
    const post = posts.get(thread.url);
    if (!post) continue;
    cards.push({
      placeKey: thread.url,
      kind: 'listen_thread',
      title: post.title,
      answers: post.cited_answers,
      promptIds: thread.promptIds,
      exampleUrls: [thread.url],
      note: thread.fit,
      lastCited: weekStart,
      score: 0,
      citingRunIds: [],
    });
  }
  selection.topics.forEach((topic, index) => {
    cards.push({
      placeKey: `topic:${weekStart}:${index + 1}`,
      kind: 'listen_topic',
      title: topic.title,
      answers: 0,
      promptIds: topic.promptIds,
      exampleUrls: topic.postUrls,
      note: topic.question,
      lastCited: weekStart,
      score: 0,
      citingRunIds: [],
    });
  });
  return cards;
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
  const gaps = classified.slice(0, GAP_LIST_SIZE);
  const week = weekStartOf(now);
  const taken = new Set(gaps.map((place) => place.placeKey));
  const cards = (await listenCards(domainId, week)).filter((card) => !taken.has(card.placeKey));
  const list = [...gaps, ...cards];
  await storeWeek(domainId, week, list, now);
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
  // Ask for all due sites: those that wait for a retry or for Listen must not take a place.
  const due = await sitesDue(now, Number.POSITIVE_INFINITY);
  const week = weekStartOf(now);
  const sites: typeof due = [];
  for (const site of due) {
    if (sites.length >= MAX_SITES_PER_TICK) break;
    if (failedUntil.has(site.domainId)) continue;
    // Not a failure and no retry delay: the next tick asks again.
    if (await listenBlocksBuild(site.domainId, week, now)) continue;
    sites.push(site);
  }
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
