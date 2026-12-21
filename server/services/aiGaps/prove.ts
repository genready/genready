/**
 * Prove (phase 3b): did the work of a brief help? It runs for 4 weeks after the
 * user marks the brief Done.
 *
 * Signal 1: the place names the brand. The job reads the page once a week
 * (`checkBriefs`). For an own-site brief it is the live page plus its Search
 * Console impressions.
 * Signal 2: the share of answers that name or cite the brand before and after
 * Done, from the track runs that 3a makes anyway. No new paid runs.
 */
import { pool } from '../../db';
import { GAP_WINDOW_DAYS, type GapKind } from '../../../shared/aiGaps';
import { redditThreadKey, xStatusKey } from '../../../shared/listen';
import type { ProveView, Share } from '../../../shared/aiGapTypes';
import { COUNTED_RUN_SQL } from '../aiTracking/analysis';
import { errorLabel } from '../aiTracking/queue';
import { addDays, todayUtc } from '../aiTracking/schedule';
import { readPageImpressions } from '../searchConsole/liveData';
import { proveReply, replyCheckReady } from '../listen/prove';
import { namesBrand } from './brandMatch';
import { fetchPageForCheck } from './pageText';
import { isHostKey, platformOf, HOST_PREFIX } from './places';

/** Prove runs for 4 weeks. */
export const PROVE_DAYS = 28;
const MAX_CHECKS_PER_TICK = 10;
/** A page is read again after 7 days. */
const CHECK_EVERY_DAYS = 7;
/** Safety bound of the candidate read. */
const MAX_CANDIDATES = 50;
const DAY_MS = 86_400_000;

// --- Signal 1 -------------------------------------------------------------------

/** The newest weekly check of a brief. */
export interface ProveCheck {
  checkedOn: string;
  named: boolean | null;
  httpStatus: number | null;
  impressions: number | null;
}

/** A page of the site: an own-site plan, and a topic plan of Listen. */
const isOwnPageKind = (kind: GapKind): boolean => kind === 'own_site' || kind === 'listen_topic';

export function signal1Of(kind: GapKind, latest: ProveCheck | null): ProveView['signal1'] {
  if (!latest) return { state: 'waiting', checkedOn: null, impressions: null, score: null };
  const base = { checkedOn: latest.checkedOn, impressions: latest.impressions, score: null };
  // A reply: `named` holds "the reply is live". Its score sits in the `impressions` column
  // (no new column) and is shown as `score`, never as impressions.
  if (kind === 'listen_thread') {
    const reply = { checkedOn: latest.checkedOn, impressions: null, score: latest.impressions };
    if (latest.named === null) return { state: 'unreadable', ...reply };
    return { state: latest.named ? 'live' : 'removed', ...reply };
  }
  // Your own page needs no brand match: it is green when it answers.
  if (isOwnPageKind(kind) && latest.httpStatus === 200) return { state: 'live', ...base };
  if (latest.named === null) return { state: 'unreadable', ...base };
  return { state: latest.named ? 'named' : 'not_named', ...base };
}

export { namesBrand };

// --- Signal 2 -------------------------------------------------------------------

const percent = (part: number, whole: number): number | null =>
  whole === 0 ? null : Math.round((part * 100) / whole);

export interface ProveBrief {
  promptIds: string[];
  placeKey: string;
  kind: GapKind;
  doneAt: Date;
}

interface ShareRow {
  before_answers: number;
  before_mentioned: number;
  before_cited: number;
  after_answers: number;
  after_mentioned: number;
  after_cited: number;
}

const shareOf = (answers: number, mentioned: number, cited: number): Share => ({
  answers,
  mentionedPct: percent(mentioned, answers),
  citedPct: percent(cited, answers),
});

/**
 * The share of answers that name and cite the brand, for the 28 days before
 * Done and from Done to now (28 days at most). The runs are the counted `track`
 * runs (the same rule as 3a: COUNTED_RUN_SQL) of the brief's prompts, also of a prompt that is retired now.
 */
export async function readSignal2(
  domainId: string,
  brief: ProveBrief,
  now: Date,
): Promise<ProveView['signal2']> {
  const doneDay = todayUtc(brief.doneAt);
  const beforeStart = addDays(doneDay, -GAP_WINDOW_DAYS);
  // Exclusive end of the after window: 28 days from Done, but not past today.
  const afterEnd = [addDays(doneDay, PROVE_DAYS), addDays(todayUtc(now), 1)].sort()[0]!;
  const empty = {
    before: shareOf(0, 0, 0),
    after: shareOf(0, 0, 0),
    placeNamesYou: isOwnPageKind(brief.kind) ? null : 0,
  };
  if (brief.promptIds.length === 0) return empty;

  const [shares, placeNamesYou] = await Promise.all([
    pool.query<ShareRow>(
      `SELECT
         count(*) FILTER (WHERE r.run_date < $4::date)::int AS before_answers,
         count(*) FILTER (WHERE r.run_date < $4::date AND r.mentioned IS TRUE)::int AS before_mentioned,
         count(*) FILTER (WHERE r.run_date < $4::date AND r.cited IS TRUE)::int AS before_cited,
         count(*) FILTER (WHERE r.run_date >= $4::date)::int AS after_answers,
         count(*) FILTER (WHERE r.run_date >= $4::date AND r.mentioned IS TRUE)::int AS after_mentioned,
         count(*) FILTER (WHERE r.run_date >= $4::date AND r.cited IS TRUE)::int AS after_cited
        FROM ai_tracking_runs r
       WHERE r.domain_id = $1 AND r.prompt_id = ANY($2::uuid[])
         AND r.kind = 'track' AND ${COUNTED_RUN_SQL}
         AND r.run_date >= $3::date AND r.run_date < $5::date`,
      [domainId, brief.promptIds, beforeStart, doneDay, afterEnd],
    ),
    isOwnPageKind(brief.kind)
      ? Promise.resolve(null)
      : brief.kind === 'listen_thread'
        ? countThreadNamesYou(domainId, brief, doneDay, afterEnd)
        : countPlaceNamesYou(domainId, brief, doneDay, afterEnd),
  ]);
  const row = shares.rows[0];
  if (!row) return { ...empty, placeNamesYou };
  return {
    before: shareOf(row.before_answers, row.before_mentioned, row.before_cited),
    after: shareOf(row.after_answers, row.after_mentioned, row.after_cited),
    placeNamesYou,
  };
}

/** The answers after Done that cite the place and name the brand. */
async function countPlaceNamesYou(
  domainId: string,
  brief: ProveBrief,
  doneDay: string,
  afterEnd: string,
): Promise<number> {
  const platform = isHostKey(brief.placeKey) ? brief.placeKey.slice(HOST_PREFIX.length) : null;
  const match = platform ? `(u.host = $5 OR u.host LIKE '%.' || $5)` : 'u.url = $5';
  const { rows } = await pool.query<{ run_id: string; host: string }>(
    `SELECT DISTINCT r.id AS run_id, u.host
       FROM ai_tracking_runs r
       JOIN ai_answer_sources s ON s.run_id = r.id
       JOIN ai_source_urls u ON u.id = s.source_url_id
      WHERE r.domain_id = $1 AND r.prompt_id = ANY($2::uuid[])
        AND r.kind = 'track' AND ${COUNTED_RUN_SQL} AND r.mentioned IS TRUE
        AND r.run_date >= $3::date AND r.run_date < $4::date
        AND ${match}`,
    [domainId, brief.promptIds, doneDay, afterEnd, platform ?? brief.placeKey],
  );
  // The SQL takes any subdomain: the platform rules decide which host counts.
  const kept = platform ? rows.filter((row) => platformOf(row.host) === platform) : rows;
  return new Set(kept.map((row) => row.run_id)).size;
}

/**
 * The answers after Done that cite the thread of a reply and name the brand. The SQL narrows by
 * the id of the thread. The thread key decides: a comment link, a slug and a host variant of the
 * same thread all count, another thread with the same id prefix does not.
 */
async function countThreadNamesYou(
  domainId: string,
  brief: ProveBrief,
  doneDay: string,
  afterEnd: string,
): Promise<number> {
  const needle = threadNeedle(brief.placeKey);
  if (!needle) return 0;
  const { rows } = await pool.query<{ run_id: string; url: string }>(
    `SELECT DISTINCT r.id AS run_id, u.url
       FROM ai_tracking_runs r
       JOIN ai_answer_sources s ON s.run_id = r.id
       JOIN ai_source_urls u ON u.id = s.source_url_id
      WHERE r.domain_id = $1 AND r.prompt_id = ANY($2::uuid[])
        AND r.kind = 'track' AND ${COUNTED_RUN_SQL} AND r.mentioned IS TRUE
        AND r.run_date >= $3::date AND r.run_date < $4::date
        AND u.url ILIKE '%' || $5 || '%'`,
    [domainId, brief.promptIds, doneDay, afterEnd, needle],
  );
  const key = threadKeyOf(brief.placeKey);
  return new Set(rows.filter((row) => threadKeyOf(row.url) === key).map((row) => row.run_id)).size;
}

const threadKeyOf = (url: string): string | null => redditThreadKey(url) ?? xStatusKey(url);

/** The part of a thread URL that holds its id: "/comments/<id>/" or "/status/<id>". */
function threadNeedle(placeKey: string): string | null {
  const reddit = redditThreadKey(placeKey);
  if (reddit) return `/comments/${reddit.split('/')[6]}`;
  const x = xStatusKey(placeKey);
  return x ? `/status/${x.split('/')[5]}` : null;
}

// --- The view -------------------------------------------------------------------

export interface ProveSource extends ProveBrief {
  id: string;
  status: string;
  domainId: string;
}

interface CheckRow {
  brief_id: string;
  checked_on: string;
  named: boolean | null;
  http_status: number | null;
  impressions: number | null;
}

/** The newest check of each brief. */
async function latestChecks(briefIds: readonly string[]): Promise<Map<string, ProveCheck>> {
  if (briefIds.length === 0) return new Map();
  const { rows } = await pool.query<CheckRow>(
    `SELECT DISTINCT ON (brief_id) brief_id, checked_on::text AS checked_on, named, http_status,
            impressions
       FROM ai_brief_checks WHERE brief_id = ANY($1::uuid[])
      ORDER BY brief_id, checked_on DESC`,
    [briefIds],
  );
  return new Map(
    rows.map((row) => [
      row.brief_id,
      {
        checkedOn: row.checked_on,
        named: row.named,
        httpStatus: row.http_status,
        impressions: row.impressions,
      },
    ]),
  );
}

/** Prove of each brief, null while it is open or dismissed. The same order as `briefs`. */
export async function readProves(
  briefs: readonly ProveSource[],
  now: Date,
): Promise<(ProveView | null)[]> {
  const proving = briefs.filter((b) => (b.status === 'done' || b.status === 'closed') && b.doneAt);
  const checks = await latestChecks(proving.map((b) => b.id));
  const views = new Map(
    await Promise.all(
      proving.map(async (b) => {
        const doneOn = todayUtc(b.doneAt);
        const view: ProveView = {
          doneOn,
          endsOn: addDays(doneOn, PROVE_DAYS),
          signal1: signal1Of(b.kind, checks.get(b.id) ?? null),
          signal2: await readSignal2(b.domainId, b, now),
        };
        return [b.id, view] as const;
      }),
    ),
  );
  return briefs.map((b) => views.get(b.id) ?? null);
}

// --- The weekly check -----------------------------------------------------------

interface Candidate {
  id: string;
  domain_id: string;
  user_id: string;
  place_key: string;
  kind: string;
  result_url: string | null;
  done_at: Date;
  last_check: string | null;
  brand_names: string[] | null;
}

/**
 * The URL to read: the cited page of an article brief, else the page that the
 * user gave. A `host:` key is never read.
 */
function urlToRead(c: Candidate): string | null {
  if (c.kind === 'article' && !isHostKey(c.place_key)) return c.place_key;
  if (c.kind === 'platform' || isOwnPageKind(c.kind as GapKind)) return c.result_url;
  // A reply is not a page: Listen reads it with its own check.
  return null;
}

/**
 * Reads and stores one check. `skipped`: Listen skipped a reply check. `started`: a reply check
 * triggered its collect. `pending`: a reply check runs and only its progress was read. None of
 * these stores a row, so the brief is picked again: on the next tick of the same day, as it still
 * has no check of today.
 */
async function checkOne(
  c: Candidate,
  today: string,
  now: Date,
): Promise<'stored' | 'started' | 'pending' | 'skipped'> {
  const url = urlToRead(c);
  let named: boolean | null = null;
  let httpStatus: number | null = null;
  let impressions: number | null = null;
  if (c.kind === 'listen_thread') {
    // `named` holds "the reply is live" and `impressions` holds its score.
    const reply = await proveReply(c.id, c.result_url, now);
    if (!reply) return 'skipped';
    if (reply === 'started' || reply === 'pending') return reply;
    named = reply.live;
    impressions = reply.score;
  } else if (url) {
    const page = await fetchPageForCheck(url);
    httpStatus = page.status;
    named = page.text === null ? null : namesBrand(page.text, c.brand_names ?? []);
    if (isOwnPageKind(c.kind as GapKind)) {
      impressions = await readPageImpressions(
        c.user_id,
        c.domain_id,
        url,
        todayUtc(c.done_at),
        today,
      );
    }
  }
  await pool.query(
    `INSERT INTO ai_brief_checks (brief_id, checked_on, named, http_status, impressions)
     VALUES ($1, $2::date, $3, $4, $5)
     ON CONFLICT (brief_id, checked_on) DO NOTHING`,
    [c.id, today, named, httpStatus, impressions],
  );
  return 'stored';
}

/**
 * Reads the page of each done brief that has no check in the last 7 days (the
 * oldest check first, at most 10 briefs per tick) and stores one row. A brief
 * whose Done is 4 weeks old gets one last check and is closed in the same
 * pass. A reply check that is still pending stores no row: the brief is asked
 * for again on the next tick, and a 4-week reply waits up to 1 more day for
 * its last check. Returns the number of briefs checked.
 */
export async function checkBriefs(now: Date): Promise<number> {
  const today = todayUtc(now);
  const { rows } = await pool.query<Candidate>(
    `SELECT b.id, b.domain_id, d.user_id, b.place_key, b.kind, b.result_url, b.done_at,
            c.last_check, p.brand_names
       FROM ai_briefs b
       JOIN domains d ON d.id = b.domain_id
       LEFT JOIN ai_tracking_profiles p ON p.domain_id = b.domain_id
       LEFT JOIN LATERAL (
         SELECT max(checked_on)::text AS last_check FROM ai_brief_checks WHERE brief_id = b.id
       ) c ON TRUE
      WHERE b.status = 'done' AND d.paused_at IS NULL
        AND (c.last_check IS NULL OR c.last_check::date <= $1::date OR b.done_at <= $2)
        AND ($3::boolean OR b.kind <> 'listen_thread' OR b.done_at <= $2)
      ORDER BY c.last_check NULLS FIRST, b.done_at, b.id
      LIMIT ${MAX_CANDIDATES}`,
    [
      addDays(today, -CHECK_EVERY_DAYS),
      new Date(now.getTime() - PROVE_DAYS * DAY_MS),
      // While Listen cannot check a reply, a reply brief is asked for only to close it, so the
      // skipped ones cannot fill the candidate list.
      replyCheckReady(now),
    ],
  );
  let checked = 0;
  // Checks of this tick: the stored ones and the reply checks that started a collect. A reply check
  // that only read its progress takes no slot, so it cannot hold back the page checks.
  let started = 0;
  for (const c of rows) {
    const needsCheck = c.last_check !== today;
    if (needsCheck && started >= MAX_CHECKS_PER_TICK) continue;
    try {
      const result = needsCheck ? await checkOne(c, today, now) : 'skipped';
      const stored = result === 'stored';
      const age = now.getTime() - c.done_at.getTime();
      // A pending last check of a reply waits, at most 1 more day, so the brief closes with it.
      const running = result === 'started' || result === 'pending';
      const waitsForCheck = running && age < (PROVE_DAYS + 1) * DAY_MS;
      if (age >= PROVE_DAYS * DAY_MS && !waitsForCheck) {
        await pool.query(
          `UPDATE ai_briefs SET status = 'closed', closed_at = $2
            WHERE id = $1 AND status = 'done'`,
          [c.id, now],
        );
      }
      if (stored) checked += 1;
      if (stored || result === 'started') started += 1;
    } catch (err) {
      console.error(`[ai-gaps] the check of brief ${c.id} failed: ${errorLabel(err)}`);
    }
  }
  if (checked > 0) console.warn(`[ai-gaps] checked ${checked} brief(s)`);
  return checked;
}
