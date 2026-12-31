/**
 * The read models of the AI visibility section. The callers check the owner of
 * the domain first: only getOverview gets the user, for the Search Console link.
 * Nothing here returns vendor ids, credits, spend numbers or stored error texts.
 */
import {
  AI_ENGINES,
  ANSWER_TEXT_RETENTION_DAYS,
  type AiEngine,
  type AiRunStatus,
  type ProfileStatus,
  type PromptGroup,
  type PromptSource,
  type Schedule,
} from '../../../shared/aiTracking';
import type {
  AiVisibilityOverview,
  AnswerView,
  OverviewRange,
  ProfileView,
  PromptRow,
  RunResult,
  WeekView,
} from '../../../shared/aiVisibilityTypes';
import { pool } from '../../db';
import { searchConsoleState } from '../searchConsole/googleClient';
import { getFixMarkers } from '../searchConsole/history';
import { loadTarget } from '../searchConsole/liveData';
import { COUNTED_RUN_SQL, sourceHost, weekStartOf } from './analysis';
import { addDays, nextScheduledDay, todayUtc } from './schedule';
import { startBlockOf } from './activations';
import { readProgress } from './progress';
import { getSpendStatus } from './spend';
import { submitsPaused } from './submitPause';

const MAX_TOP_SOURCES = 10;
/** More than any answer cites. */
const MAX_SOURCES = 200;
const RETENTION_MS = ANSWER_TEXT_RETENTION_DAYS * 86_400_000;
/** Weeks in each range, with the current week. "all" ends at 10 years, so the rows stay bounded. */
const RANGE_WEEKS: Readonly<Record<OverviewRange, number>> = { '12w': 12, '6m': 26, all: 520 };

const percent = (part: number, whole: number): number | null =>
  whole === 0 ? null : (part / whole) * 100;

// --- Profile ----------------------------------------------------------------------

interface ProfileRow {
  status: ProfileStatus;
  reviewed: boolean;
  schedule: Schedule;
  next_run_date: string | null;
  verified: boolean;
  brand_names: string[];
  country: string | null;
  language: string | null;
}

async function readProfile(domainId: string): Promise<ProfileRow | null> {
  const { rows } = await pool.query<ProfileRow>(
    `SELECT p.status, p.reviewed_at IS NOT NULL AS reviewed, p.schedule,
            p.next_run_date::text AS next_run_date, d.verification_status = 'verified' AS verified,
            p.brand_names, p.country, p.language
     FROM ai_tracking_profiles p JOIN domains d ON d.id = p.domain_id
     WHERE p.domain_id = $1`,
    [domainId],
  );
  return rows[0] ?? null;
}

async function capacityOf(
  status: ProfileStatus,
  now: Date,
): Promise<AiVisibilityOverview['capacity']> {
  if (status === 'paused') return 'delayed';
  const { level } = await getSpendStatus(now);
  if (status === 'draft') return level === 'ok' ? 'ok' : 'waiting';
  return level === 'capped' ? 'delayed' : 'ok';
}

/** A day before today was missed. The job does not make it up: it plans the next day of the schedule. */
function nextCheckOf(profile: ProfileRow, now: Date): string | null {
  if (profile.status !== 'active' || !profile.verified) return null;
  const today = todayUtc(now);
  const planned = profile.next_run_date;
  return planned !== null && planned >= today ? planned : nextScheduledDay(profile.schedule, today);
}

/** The same conditions as the Search Console read of the setup. */
async function hasSearchConsole(userId: string, domainId: string): Promise<boolean> {
  if (searchConsoleState() !== 'enabled') return false;
  const target = await loadTarget(userId, domainId);
  return target !== 'no_property' && target.connectionStatus !== 'revoked';
}

// --- Weeks ------------------------------------------------------------------------

export interface WeeklyRow {
  week_start: string;
  engine: AiEngine | 'all';
  branded: boolean;
  answers: number;
  mentioned: number;
  cited: number;
  aio_queries: number;
  aio_present: number;
  run_days: number;
  low_pct: number | null;
  high_pct: number | null;
}

/** One week on all engines, from its rows. The one place that decides which rows count (the main row is engine all, not branded). */
export function toWeekView(weekStart: string, rows: readonly WeeklyRow[]): WeekView {
  const rowOf = (engine: WeeklyRow['engine'], branded: boolean) =>
    rows.find((r) => r.engine === engine && r.branded === branded);
  const numbersOf = (row: WeeklyRow | undefined) => ({
    answers: row?.answers ?? 0,
    mentionedPct: row ? percent(row.mentioned, row.answers) : null,
    citedPct: row ? percent(row.cited, row.answers) : null,
  });
  const all = rowOf('all', false);
  const branded = rowOf('all', true);
  return {
    weekStart,
    ...numbersOf(all),
    lowPct: all?.low_pct ?? null,
    highPct: all?.high_pct ?? null,
    runDays: all?.run_days ?? 0,
    engines: AI_ENGINES.map((engine) => {
      const row = rowOf(engine, false);
      const hasAio = engine === 'aioverview' && row !== undefined;
      return {
        engine,
        ...numbersOf(row),
        aioPresentPct: hasAio ? percent(row.aio_present, row.aio_queries) : null,
      };
    }),
    branded: branded
      ? { answers: branded.answers, mentionedPct: percent(branded.mentioned, branded.answers) }
      : null,
  };
}

/** The weeks from `from` on and always the newest week, ascending. */
async function readWeeks(domainId: string, from: string): Promise<WeekView[]> {
  const { rows } = await pool.query<WeeklyRow>(
    `SELECT week_start::text AS week_start, engine, branded, answers, mentioned, cited,
            aio_queries, aio_present, run_days, low_pct, high_pct
     FROM ai_tracking_weekly
     WHERE domain_id = $1 AND (week_start >= $2::date OR week_start = (
       SELECT MAX(week_start) FROM ai_tracking_weekly WHERE domain_id = $1))
     ORDER BY week_start`,
    [domainId, from],
  );
  const byWeek = new Map<string, WeeklyRow[]>();
  for (const row of rows) {
    byWeek.set(row.week_start, [...(byWeek.get(row.week_start) ?? []), row]);
  }
  return [...byWeek].map(([weekStart, own]) => toWeekView(weekStart, own));
}

/**
 * The days (UTC) on which a track prompt was retired or added. An edit does
 * both. The prompts of the first day are the start, not a change.
 */
async function readPromptChanges(domainId: string, from: string): Promise<string[]> {
  const { rows } = await pool.query<{ day: string }>(
    `WITH own AS (
       SELECT (created_at AT TIME ZONE 'UTC')::date AS created,
              (retired_at AT TIME ZONE 'UTC')::date AS retired
       FROM ai_tracking_prompts WHERE domain_id = $1 AND kind = 'track')
     SELECT c.changed::text AS day
     FROM (SELECT retired AS changed FROM own
           UNION
           SELECT created FROM own WHERE created > (SELECT MIN(created) FROM own)) c
     WHERE c.changed >= $2::date
     ORDER BY c.changed`,
    [domainId, from],
  );
  return rows.map((r) => r.day);
}

/**
 * The 10 hosts that the most answers of the week cite. The answers are the ones
 * behind the main percentages: counted, and without the branded prompts.
 */
export async function getTopSources(
  domainId: string,
  weekStart: string,
): Promise<{ host: string; count: number }[]> {
  const { rows } = await pool.query<{ host: string; count: number }>(
    `SELECT u.host, COUNT(DISTINCT r.id)::int AS "count"
     FROM ai_tracking_runs r
     JOIN ai_tracking_prompts q ON q.id = r.prompt_id
     JOIN ai_answer_sources s ON s.run_id = r.id
     JOIN ai_source_urls u ON u.id = s.source_url_id
     WHERE r.domain_id = $1 AND r.run_date >= $2::date AND r.run_date < $3::date
       AND r.kind = 'track' AND NOT q.branded AND ${COUNTED_RUN_SQL}
     GROUP BY u.host
     ORDER BY "count" DESC, u.host
     LIMIT ${MAX_TOP_SOURCES}`,
    [domainId, weekStart, addDays(weekStart, 7)],
  );
  return rows;
}

/**
 * Throws DomainNotFoundError when the domain is gone. A draft that the user did
 * not review yet is not set up: it holds no prompts and no answers.
 */
export async function getOverview(
  userId: string,
  domainId: string,
  range: OverviewRange,
  now: Date = new Date(),
): Promise<AiVisibilityOverview> {
  const profile = await readProfile(domainId);
  if (!profile || (profile.status === 'draft' && !profile.reviewed)) {
    return {
      state: 'not_set_up',
      capacity: 'ok',
      nextCheck: null,
      latestWeek: null,
      series: [],
      markers: [],
      promptChanges: [],
      topSources: [],
      searchConsoleAvailable: await hasSearchConsole(userId, domainId),
      progress: null,
      startLimit: null,
    };
  }
  const from = addDays(weekStartOf(now), -7 * (RANGE_WEEKS[range] - 1));
  const [capacity, weeks, searchConsoleAvailable] = await Promise.all([
    capacityOf(profile.status, now),
    readWeeks(domainId, from),
    hasSearchConsole(userId, domainId),
  ]);
  const latestWeek = weeks.at(-1) ?? null;
  const series = weeks.filter((w) => w.weekStart >= from);
  const first = series[0]?.weekStart;
  const paused = capacity === 'delayed' || submitsPaused(now);
  const [markers, promptChanges, topSources, progress, startLimit] = await Promise.all([
    first ? getFixMarkers(domainId, first) : [],
    first ? readPromptChanges(domainId, first) : [],
    latestWeek ? getTopSources(domainId, latestWeek.weekStart) : [],
    readProgress(domainId, now, { paused }),
    profile.status === 'draft' ? startBlockOf(userId, domainId, now) : null,
  ]);
  return {
    state: profile.status,
    capacity,
    nextCheck: nextCheckOf(profile, now),
    latestWeek,
    series,
    markers,
    promptChanges,
    topSources,
    searchConsoleAvailable,
    progress,
    startLimit,
  };
}

// --- Prompts ----------------------------------------------------------------------

interface PromptRunRow {
  id: string;
  text: string;
  search_query: string;
  group: PromptGroup;
  branded: boolean;
  source: PromptSource;
  engine: AiEngine;
  /** This and the fields below are null when the prompt has no run on the engine. */
  run_id: string | null;
  run_date: string | null;
  status: Exclude<AiRunStatus, 'skipped'> | null;
  counted: boolean | null;
  mentioned: boolean | null;
  cited: boolean | null;
  aio_present: boolean | null;
}

function resultOf(row: PromptRunRow): RunResult {
  if (row.status === 'pending' || row.status === 'submitted') return 'pending';
  if (row.status !== 'done') return 'failed';
  if (row.engine === 'aioverview' && row.aio_present === false) return 'no_aio';
  // An empty answer is not in the percentages, so "not named" would be wrong.
  if (!row.counted) return 'failed';
  if (row.mentioned) return row.cited ? 'named_cited' : 'named';
  return row.cited ? 'cited' : 'not_named';
}

/**
 * Every active prompt on every engine with its newest run. A skipped run was
 * never sent, so it has no result and the run before it shows. With `finishedOnly`
 * the same is true for a run that still waits for its answer. Each newest run
 * is one lookup in the unique index on (prompt_id, engine, run_date, kind).
 */
async function readPrompts(domainId: string, finishedOnly: boolean): Promise<PromptRow[]> {
  const { rows } = await pool.query<PromptRunRow>(
    `SELECT q.id, q.text, q.search_query, q."group", q.branded, q.source, e.engine, last.*
     FROM ai_tracking_prompts q
     CROSS JOIN unnest($2::text[]) AS e(engine)
     LEFT JOIN LATERAL (
       SELECT r.id AS run_id, r.run_date::text AS run_date, r.status, r.mentioned, r.cited,
              r.aio_present, ${COUNTED_RUN_SQL} AS counted
       FROM ai_tracking_runs r
       WHERE r.prompt_id = q.id AND r.engine = e.engine AND r.kind = 'track'
         AND r.status <> ALL($3::text[])
       ORDER BY r.run_date DESC
       LIMIT 1) last ON TRUE
     WHERE q.domain_id = $1 AND q.kind = 'track' AND q.retired_at IS NULL
     ORDER BY q.created_at, q.id`,
    [domainId, [...AI_ENGINES], finishedOnly ? ['skipped', 'pending', 'submitted'] : ['skipped']],
  );
  const byPrompt = new Map<string, PromptRunRow[]>();
  for (const row of rows) byPrompt.set(row.id, [...(byPrompt.get(row.id) ?? []), row]);
  return [...byPrompt.values()].map((own) => {
    const latestOn = (engine: AiEngine) => {
      const row = own.find((r) => r.engine === engine);
      if (!row?.run_id || !row.run_date) return null;
      return { runId: row.run_id, runDate: row.run_date, result: resultOf(row) };
    };
    const { id, text, search_query: searchQuery, group, branded, source } = own[0];
    return {
      id,
      text,
      searchQuery,
      group,
      branded,
      source,
      latest: {
        chatgpt: latestOn('chatgpt'),
        aioverview: latestOn('aioverview'),
        aimode: latestOn('aimode'),
        gemini: latestOn('gemini'),
      },
    };
  });
}

/** The settings and the active prompts. A domain without a profile has an empty view. */
export async function getProfileView(
  domainId: string,
  { finishedOnly = false }: { finishedOnly?: boolean } = {},
): Promise<ProfileView> {
  const profile = await readProfile(domainId);
  if (!profile) return { brandNames: [], country: null, language: null, prompts: [] };
  return {
    brandNames: profile.brand_names,
    country: profile.country,
    language: profile.language,
    prompts: await readPrompts(domainId, finishedOnly),
  };
}

// --- One answer ---------------------------------------------------------------------

/**
 * Null when the run is not of this domain. The cleanup removes old texts once a
 * day, so the age is also checked here. Only http and https URLs leave this
 * function: the sources are vendor data and become links.
 */
export async function getAnswer(
  domainId: string,
  runId: string,
  now: Date = new Date(),
): Promise<AnswerView | null> {
  const { rows } = await pool.query<{
    run_id: string;
    engine: AiEngine;
    run_date: string;
    prompt: string;
    text: string | null;
    text_created_at: Date | null;
  }>(
    `SELECT r.id AS run_id, r.engine, r.run_date::text AS run_date, q.text AS prompt,
            t.text, t.created_at AS text_created_at
     FROM ai_tracking_runs r
     JOIN ai_tracking_prompts q ON q.id = r.prompt_id
     LEFT JOIN ai_answer_texts t ON t.run_id = r.id
     WHERE r.id = $1 AND r.domain_id = $2`,
    [runId, domainId],
  );
  const run = rows[0];
  if (!run) return null;
  const { rows: sources } = await pool.query<AnswerView['sources'][number]>(
    `SELECT s.position, u.url, u.first_label AS label
     FROM ai_answer_sources s JOIN ai_source_urls u ON u.id = s.source_url_id
     WHERE s.run_id = $1 ORDER BY s.position LIMIT ${MAX_SOURCES}`,
    [runId],
  );
  const storedAt = run.text_created_at?.getTime() ?? Number.NEGATIVE_INFINITY;
  return {
    runId: run.run_id,
    engine: run.engine,
    runDate: run.run_date,
    prompt: run.prompt,
    text: now.getTime() - storedAt <= RETENTION_MS ? run.text : null,
    sources: sources.filter((source) => sourceHost(source.url) !== null),
  };
}
