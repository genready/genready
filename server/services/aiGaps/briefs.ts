/**
 * The brief store (phase 3b): the list of the week for the dashboard, the
 * monthly limit, the write of a brief, and Done and Dismiss.
 *
 * The limit is 4 briefs per site per UTC calendar month. Every status counts,
 * a dismissed brief too. A failed write inserts nothing, so it does not count.
 * A self-hosted copy has no limit: its owner pays for the model with an own key.
 * `ai_gap_places` is a table that all sites share: nothing here reads it.
 */
import type { PoolClient } from '../../dbTypes';
import { pool } from '../../db';
import {
  BRIEFS_PER_MONTH,
  GAP_WINDOW_DAYS,
  isListenKind,
  type GapKind,
} from '../../../shared/aiGaps';
import {
  redditCommentId,
  redditThreadKey,
  xStatusKey,
  type ListenSource,
} from '../../../shared/listen';
import type {
  BriefContent,
  BriefStatus,
  BriefSummary,
  BriefView,
  GapList,
  GapPlace,
} from '../../../shared/aiGapTypes';
import { isSelfHosted } from '../../selfHost/mode';
import { weekStartOf } from '../aiTracking/analysis';
import { errorLabel } from '../aiTracking/queue';
import { addDays, todayUtc } from '../aiTracking/schedule';
import type { TrackingLlm } from '../aiTracking/llm';
import { pageAddress } from '../aiTracking/draft';
import { collectSetupInputs } from '../aiTracking/setupInputs';
import { inTransaction } from '../aiTracking/transaction';
import { listenBriefInput } from '../listen/briefInput';
import { writeBrief, type BriefInput } from './briefWriter';
import { fetchPage } from './pageText';
import { readProves } from './prove';
import { HOST_PREFIX, isHostKey, isOwnHost, platformOf, registrableHost } from './places';

export type BriefErrorCode =
  | 'NOT_IN_LIST'
  | 'LIMIT'
  | 'OPEN_BRIEF'
  | 'WRITE_FAILED'
  | 'BUSY'
  // Done and Dismiss.
  | 'NOT_FOUND'
  | 'NOT_OPEN'
  | 'URL_REQUIRED'
  | 'URL_INVALID'
  | 'URL_WRONG_HOST'
  | 'URL_WRONG_THREAD';

export class BriefError extends Error {
  readonly code: BriefErrorCode;
  constructor(code: BriefErrorCode) {
    super(code);
    this.name = 'BriefError';
    this.code = code;
  }
}

const MAX_PROMPTS = 10;
const MAX_EXCERPTS = 3;
const EXCERPT_CHARS = 600;
const MAX_CITATION_ROWS = 1000;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The English name of the UTC month of `now`. */
export function monthName(now: Date): string {
  return MONTHS[now.getUTCMonth()]!;
}

/** The English name of the month after the UTC month of `now`. */
export function nextMonthName(now: Date): string {
  return MONTHS[(now.getUTCMonth() + 1) % 12]!;
}

function monthBounds(now: Date): { from: Date; to: Date } {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return { from: new Date(Date.UTC(year, month, 1)), to: new Date(Date.UTC(year, month + 1, 1)) };
}

// --- The limit ------------------------------------------------------------------

interface Queryable {
  query: PoolClient['query'];
}

async function briefsUsed(db: Pick<Queryable, 'query'>, domainId: string, now: Date) {
  const { from, to } = monthBounds(now);
  const { rows } = await db.query(
    `SELECT count(*)::int AS used FROM ai_briefs
      WHERE domain_id = $1 AND created_at >= $2 AND created_at < $3`,
    [domainId, from, to],
  );
  return Number((rows[0] as { used: number } | undefined)?.used ?? 0);
}

/**
 * The briefs of the UTC calendar month of `now` that the site can still make.
 * Every status counts. Null means no limit.
 */
export async function briefsLeft(domainId: string, now: Date): Promise<number | null> {
  if (isSelfHosted()) return null;
  return Math.max(0, BRIEFS_PER_MONTH - (await briefsUsed(pool, domainId, now)));
}

// --- Views ----------------------------------------------------------------------

interface BriefRow {
  id: string;
  domain_id: string;
  place_key: string;
  kind: string;
  title: string | null;
  prompt_ids: string[];
  example_urls: string[];
  content: BriefContent;
  status: BriefStatus;
  result_url: string | null;
  created_at: Date;
  done_at: Date | null;
}

const BRIEF_COLUMNS = `id, domain_id, place_key, kind, title, prompt_ids, example_urls, content, status,
  result_url, created_at, done_at`;

interface PromptRow {
  id: string;
  text: string;
  tracked: boolean;
}

/** The prompts with these ids, in the order of the ids. An id without a prompt is left out. */
async function readPrompts(ids: readonly string[]): Promise<PromptRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await pool.query<PromptRow>(
    `SELECT id, text, retired_at IS NULL AS tracked FROM ai_tracking_prompts
      WHERE id = ANY($1::uuid[])`,
    [ids],
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

async function viewsOf(rows: readonly BriefRow[], now: Date): Promise<BriefView[]> {
  const [promptRows, proves] = await Promise.all([
    readPrompts([...new Set(rows.flatMap((row) => row.prompt_ids))]),
    readProves(
      rows.map((row) => ({
        id: row.id,
        domainId: row.domain_id,
        status: row.status,
        placeKey: row.place_key,
        kind: row.kind as GapKind,
        promptIds: row.prompt_ids,
        doneAt: row.done_at ?? new Date(0),
      })),
      now,
    ),
  ]);
  const prompts = new Map(promptRows.map((p) => [p.id, p]));
  return rows.map((row, index) => ({
    id: row.id,
    placeKey: row.place_key,
    kind: row.kind as GapKind,
    title: row.title,
    prompts: row.prompt_ids.flatMap((id) => {
      const prompt = prompts.get(id);
      return prompt ? [{ text: prompt.text, tracked: prompt.tracked }] : [];
    }),
    exampleUrls: row.example_urls,
    content: row.content,
    status: row.status,
    resultUrl: row.result_url,
    createdAt: row.created_at.toISOString(),
    doneAt: row.done_at ? row.done_at.toISOString() : null,
    prove: proves[index] ?? null,
  }));
}

async function viewOf(row: BriefRow, now: Date): Promise<BriefView> {
  return (await viewsOf([row], now))[0]!;
}

export async function listBriefs(domainId: string, now: Date = new Date()): Promise<BriefView[]> {
  const { rows } = await pool.query<BriefRow>(
    `SELECT ${BRIEF_COLUMNS} FROM ai_briefs
      WHERE domain_id = $1 ORDER BY created_at DESC, id LIMIT 200`,
    [domainId],
  );
  return viewsOf(rows, now);
}

async function readBriefRow(domainId: string, briefId: string): Promise<BriefRow | null> {
  const { rows } = await pool.query<BriefRow>(
    `SELECT ${BRIEF_COLUMNS} FROM ai_briefs WHERE id = $1 AND domain_id = $2`,
    [briefId, domainId],
  );
  return rows[0] ?? null;
}

/** Null when the brief does not exist or belongs to another domain. */
export async function getBrief(
  domainId: string,
  briefId: string,
  now: Date = new Date(),
): Promise<BriefView | null> {
  const row = await readBriefRow(domainId, briefId);
  return row ? viewOf(row, now) : null;
}

// --- The list of the week -------------------------------------------------------

interface BuildRow {
  week_start: string;
  built_at: Date;
}

/** The build of this week, else the newest build before it. */
async function usedBuild(domainId: string, now: Date): Promise<BuildRow | null> {
  const { rows } = await pool.query<BuildRow>(
    `SELECT week_start::text AS week_start, built_at FROM ai_gap_builds
      WHERE domain_id = $1 AND week_start <= $2::date
      ORDER BY week_start DESC LIMIT 1`,
    [domainId, weekStartOf(now)],
  );
  return rows[0] ?? null;
}

export interface GapRow {
  place_key: string;
  kind: string;
  rank: number;
  title: string | null;
  answers: number;
  prompt_ids: string[];
  example_urls: string[];
  note: string | null;
}

const GAP_COLUMNS = 'place_key, kind, rank, title, answers, prompt_ids, example_urls, note';

const TOPIC_PREFIX = 'topic:';

function hostOfKey(placeKey: string): string {
  // A topic card of Listen has no address: its key is not a URL.
  if (placeKey.startsWith(TOPIC_PREFIX)) return '';
  if (isHostKey(placeKey)) return placeKey.slice(HOST_PREFIX.length);
  try {
    return new URL(placeKey).hostname;
  } catch {
    return '';
  }
}

/** Briefs shown in the "Your briefs" part. */
const BRIEFS_SHOWN = 20;

interface SummaryRow {
  id: string;
  place_key: string;
  kind: string;
  title: string | null;
  status: BriefStatus;
  created_at: Date;
  done_at: Date | null;
}

/** The open, done and closed briefs of the site, newest first. A dismissed brief is not shown. */
async function readBriefSummaries(domainId: string): Promise<BriefSummary[]> {
  const { rows } = await pool.query<SummaryRow>(
    `SELECT id, place_key, kind, title, status, created_at, done_at FROM ai_briefs
      WHERE domain_id = $1 AND status IN ('open', 'done', 'closed')
      ORDER BY created_at DESC, id LIMIT ${BRIEFS_SHOWN}`,
    [domainId],
  );
  return rows.map((row) => ({
    id: row.id,
    placeKey: row.place_key,
    kind: row.kind as GapKind,
    title: row.title,
    host: hostOfKey(row.place_key),
    status: row.status,
    createdAt: row.created_at.toISOString(),
    doneAt: row.done_at ? row.done_at.toISOString() : null,
  }));
}

/** The link text of cited URLs, as the first answer that cited them gave it. Blank text is left out. */
async function readLinkTitles(urls: readonly string[]): Promise<Map<string, string>> {
  if (urls.length === 0) return new Map();
  const { rows } = await pool.query<{ url: string; first_label: string | null }>(
    'SELECT url, first_label FROM ai_source_urls WHERE url = ANY($1::text[])',
    [[...new Set(urls)]],
  );
  return new Map(
    rows.flatMap((row) => {
      const title = row.first_label?.trim();
      return title ? [[row.url, title] as const] : [];
    }),
  );
}

interface ListenPostInfoRow {
  url: string;
  source: ListenSource;
  community: string | null;
  posted_at: Date | null;
}

/** The source, community and date of the posts of the thread cards, by thread URL. */
async function readListenInfo(
  domainId: string,
  weekStart: string,
  urls: string[],
): Promise<Map<string, NonNullable<GapPlace['listen']>>> {
  const info = new Map<string, NonNullable<GapPlace['listen']>>();
  if (urls.length === 0) return info;
  const { rows } = await pool.query<ListenPostInfoRow>(
    `SELECT url, source, community, posted_at FROM ai_listen_posts
      WHERE domain_id = $1 AND week_start = $2::date AND url = ANY($3::text[])`,
    [domainId, weekStart, urls],
  );
  for (const row of rows) {
    info.set(row.url, {
      source: row.source,
      community: row.community,
      postedAt: row.posted_at ? row.posted_at.toISOString() : null,
    });
  }
  return info;
}

/** The list of the week that the dashboard shows. Before the first build the list is empty. */
export async function getGapList(domainId: string, now: Date): Promise<GapList> {
  const [build, left, briefs] = await Promise.all([
    usedBuild(domainId, now),
    briefsLeft(domainId, now),
    readBriefSummaries(domainId),
  ]);
  const empty: GapList = {
    weekStart: null,
    builtAt: null,
    places: [],
    briefsLeft: left,
    monthLabel: monthName(now),
    briefs,
  };
  if (!build) return empty;
  const { rows } = await pool.query<GapRow>(
    `SELECT ${GAP_COLUMNS} FROM ai_gap_weeks
      WHERE domain_id = $1 AND week_start = $2::date ORDER BY rank`,
    [domainId, build.week_start],
  );
  const keys = rows.map((row) => row.place_key);
  const [prompts, live, listen] = await Promise.all([
    readPrompts([...new Set(rows.flatMap((row) => row.prompt_ids))]),
    keys.length === 0
      ? { rows: [] }
      : pool.query<{ id: string; place_key: string; status: BriefStatus }>(
          `SELECT id, place_key, status FROM ai_briefs
            WHERE domain_id = $1 AND place_key = ANY($2::text[]) AND status IN ('open', 'done')`,
          [domainId, keys],
        ),
    readListenInfo(
      domainId,
      build.week_start,
      rows.filter((row) => row.kind === 'listen_thread').map((row) => row.place_key),
    ),
  ]);
  const text = new Map(prompts.map((p) => [p.id, p.text]));
  const brief = new Map(live.rows.map((row) => [row.place_key, row]));
  const titles = await readLinkTitles(rows.flatMap((row) => row.example_urls));
  const places: GapPlace[] = rows.map((row) => {
    const live = brief.get(row.place_key);
    return {
      placeKey: row.place_key,
      kind: row.kind as GapKind,
      rank: row.rank,
      title: row.title,
      host: hostOfKey(row.place_key),
      url: isHostKey(row.place_key) || row.kind === 'listen_topic' ? null : row.place_key,
      answers: row.answers,
      prompts: row.prompt_ids.flatMap((id) => text.get(id) ?? []),
      examples: row.example_urls.map((url) => ({ url, title: titles.get(url) ?? null })),
      brief: live ? { id: live.id, status: live.status } : null,
      note: row.note ?? null,
      listen: listen.get(row.place_key) ?? null,
    };
  });
  return { ...empty, weekStart: build.week_start, builtAt: build.built_at.toISOString(), places };
}

// --- Create ---------------------------------------------------------------------

/** The domains with a brief that is written now. Memory is enough: the server is one process. */
const writing = new Set<string>();

async function readGapRow(domainId: string, placeKey: string, now: Date): Promise<GapRow | null> {
  const build = await usedBuild(domainId, now);
  if (!build) return null;
  const { rows } = await pool.query<GapRow>(
    `SELECT ${GAP_COLUMNS} FROM ai_gap_weeks
      WHERE domain_id = $1 AND week_start = $2::date AND place_key = $3`,
    [domainId, build.week_start, placeKey],
  );
  return rows[0] ?? null;
}

async function hasLiveBrief(domainId: string, placeKey: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT id FROM ai_briefs
      WHERE domain_id = $1 AND place_key = $2 AND status IN ('open', 'done') LIMIT 1`,
    [domainId, placeKey],
  );
  return rows.length > 0;
}

interface Citation {
  run_id: string;
  engine: string;
  host: string;
  excerpt: string | null;
}

/**
 * The done track runs of the window, for the prompts of the place, that cite
 * the place and do not name the brand. A URL place matches its URL, a platform
 * place any host of the platform.
 */
async function readCitations(
  domainId: string,
  promptIds: readonly string[],
  placeKey: string,
  now: Date,
): Promise<Citation[]> {
  if (promptIds.length === 0) return [];
  const platform = isHostKey(placeKey) ? placeKey.slice(HOST_PREFIX.length) : null;
  const match = platform ? `(u.host = $4 OR u.host LIKE '%.' || $4)` : 'u.url = $4';
  const { rows } = await pool.query<Citation>(
    `SELECT r.id AS run_id, r.engine, u.host, left(t.text, ${EXCERPT_CHARS}) AS excerpt
       FROM ai_tracking_runs r
       JOIN ai_answer_sources s ON s.run_id = r.id
       JOIN ai_source_urls u ON u.id = s.source_url_id
       LEFT JOIN ai_answer_texts t ON t.run_id = r.id
      WHERE r.domain_id = $1 AND r.prompt_id = ANY($2::uuid[])
        AND r.kind = 'track' AND r.status = 'done'
        AND r.run_date > $3::date AND r.mentioned IS NOT TRUE
        AND ${match}
      ORDER BY r.run_date DESC, r.id
      LIMIT ${MAX_CITATION_ROWS}`,
    [domainId, promptIds, addDays(todayUtc(now), -GAP_WINDOW_DAYS), platform ?? placeKey],
  );
  if (!platform) return rows;
  return rows.filter((row) => platformOf(row.host) === platform);
}

async function readBrandNames(domainId: string): Promise<string[]> {
  const { rows } = await pool.query<{ brand_names: string[] | null }>(
    'SELECT brand_names FROM ai_tracking_profiles WHERE domain_id = $1',
    [domainId],
  );
  return rows[0]?.brand_names ?? [];
}

async function briefInputOf(
  userId: string,
  domainId: string,
  row: GapRow,
  now: Date,
): Promise<BriefInput> {
  const promptIds = row.prompt_ids.slice(0, MAX_PROMPTS);
  const [prompts, citations, brandNames, site] = await Promise.all([
    readPrompts(promptIds),
    readCitations(domainId, promptIds, row.place_key, now),
    readBrandNames(domainId),
    collectSetupInputs(userId, domainId, { useSearchConsole: false }),
  ]);
  const runs = new Map<string, Citation>();
  for (const citation of citations)
    if (!runs.has(citation.run_id)) runs.set(citation.run_id, citation);
  const cited = [...runs.values()];
  const kind = row.kind as GapKind;
  // The URL or the host comes from the shape of the key, never from the kind.
  const page = isHostKey(row.place_key) ? null : await fetchPage(row.place_key);
  return {
    kind,
    place: { placeKey: row.place_key, title: row.title, exampleUrls: row.example_urls },
    prompts: prompts.map((prompt) => prompt.text),
    answerExcerpts: cited
      .map((c) => (c.excerpt ?? '').trim().slice(0, EXCERPT_CHARS))
      .filter((excerpt) => excerpt !== '')
      .slice(0, MAX_EXCERPTS),
    engines: [...new Set(cited.map((c) => c.engine))].sort(),
    answerCount: row.answers,
    brandNames,
    // The Search Console queries never go to the model.
    siteInputs: {
      hostname: site.hostname,
      displayName: site.displayName,
      // A query string and a fragment can hold private values.
      pages: site.pages.map((p) => ({ ...p, url: pageAddress(p.url) })),
    },
    pageText: page?.text ?? null,
  };
}

export interface NewBrief {
  domainId: string;
  placeKey: string;
  kind: GapKind;
  title: string | null;
  promptIds: string[];
  exampleUrls: string[];
  content: BriefContent;
}

/**
 * Inserts the brief. One advisory lock per site makes the limit check and the
 * insert one step: 2 creates at the same time never pass 4 briefs in a month.
 */
export async function storeBrief(brief: NewBrief, now: Date): Promise<BriefView> {
  const row = await inTransaction(async (client) => {
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('ai-brief:' || $1::text, 0))`,
      [brief.domainId],
    );
    if (!isSelfHosted() && (await briefsUsed(client, brief.domainId, now)) >= BRIEFS_PER_MONTH) {
      throw new BriefError('LIMIT');
    }
    const { rows } = await client.query<BriefRow>(
      `INSERT INTO ai_briefs
         (domain_id, place_key, kind, title, prompt_ids, example_urls, content, created_at)
       VALUES ($1, $2, $3, $4, $5::uuid[], $6::text[], $7::jsonb, $8)
       ON CONFLICT (domain_id, place_key) WHERE status IN ('open', 'done') DO NOTHING
       RETURNING ${BRIEF_COLUMNS}`,
      [
        brief.domainId,
        brief.placeKey,
        brief.kind,
        brief.title,
        brief.promptIds,
        brief.exampleUrls,
        JSON.stringify(brief.content),
        now,
      ],
    );
    if (!rows[0]) throw new BriefError('OPEN_BRIEF');
    return rows[0];
  });
  return viewOf(row, now);
}

/**
 * Writes and stores the brief of one place of the list. The model call takes
 * seconds, so it runs outside a transaction. `writing` makes a second brief of
 * the site BUSY until this one ends.
 */
export async function createBrief(
  userId: string,
  domainId: string,
  placeKey: string,
  llm: TrackingLlm,
  now: Date,
): Promise<BriefView> {
  const row = await readGapRow(domainId, placeKey, now);
  if (!row) throw new BriefError('NOT_IN_LIST');
  if (await hasLiveBrief(domainId, placeKey)) throw new BriefError('OPEN_BRIEF');
  if ((await briefsLeft(domainId, now)) === 0) throw new BriefError('LIMIT');
  // No await between the check and the add.
  if (writing.has(domainId)) throw new BriefError('BUSY');
  writing.add(domainId);
  try {
    const input = isListenKind(row.kind as GapKind)
      ? await listenBriefInput(userId, domainId, row, now)
      : await briefInputOf(userId, domainId, row, now);
    let content: BriefContent;
    try {
      content = await writeBrief(llm, input);
    } catch (err) {
      // A bad answer and a request error are the same for the user: nothing is stored.
      console.error(`[ai-gaps] a brief of domain ${domainId} failed: ${errorLabel(err)}`);
      throw new BriefError('WRITE_FAILED');
    }
    return await storeBrief(
      {
        domainId,
        placeKey,
        kind: row.kind as GapKind,
        title: row.title,
        promptIds: row.prompt_ids,
        exampleUrls: row.example_urls,
        content,
      },
      now,
    );
  } finally {
    writing.delete(domainId);
  }
}

// --- Done and Dismiss -----------------------------------------------------------

async function siteHostOf(domainId: string): Promise<string> {
  const { rows } = await pool.query<{ hostname: string }>(
    'SELECT hostname FROM domains WHERE id = $1',
    [domainId],
  );
  return rows[0]?.hostname ?? '';
}

const NEEDS_URL: ReadonlySet<string> = new Set([
  'platform',
  'own_site',
  'listen_thread',
  'listen_topic',
]);

/**
 * A reply must be a comment in the thread of the card. Reddit: the thread key of the link is the
 * key of the card and the link holds a comment id (a thread link and a /s/ share link have none).
 * X: any post, but not the post of the card itself.
 */
function isReplyInThread(placeKey: string, replyUrl: string): boolean {
  const thread = redditThreadKey(placeKey);
  if (thread) return redditThreadKey(replyUrl) === thread && redditCommentId(replyUrl) !== null;
  const post = xStatusKey(placeKey);
  const reply = xStatusKey(replyUrl);
  return post !== null && reply !== null && reply !== post;
}

/**
 * The URL to store, or null. Http and https only. Required for a platform
 * brief and an own-site brief. A `host:` key must get a URL on that platform.
 * A platform brief on a URL key (the model can set that kind) must get a URL
 * on the registrable host of the key. An own-site brief must get a URL on the
 * site.
 */
async function checkResultUrl(
  row: BriefRow,
  resultUrl: string | null,
  domainId: string,
): Promise<string | null> {
  const platform = isHostKey(row.place_key) ? row.place_key.slice(HOST_PREFIX.length) : null;
  const needsUrl = platform !== null || NEEDS_URL.has(row.kind);
  if (resultUrl === null) {
    if (needsUrl) throw new BriefError('URL_REQUIRED');
    return null;
  }
  let url: URL;
  try {
    url = new URL(resultUrl);
  } catch {
    throw new BriefError('URL_INVALID');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new BriefError('URL_INVALID');
  }
  if (platform !== null) {
    if (platformOf(url.hostname) !== platform) throw new BriefError('URL_WRONG_HOST');
  } else if (row.kind === 'listen_thread') {
    if (!isReplyInThread(row.place_key, url.href)) throw new BriefError('URL_WRONG_THREAD');
  } else if (row.kind === 'platform') {
    if (registrableHost(url.hostname) !== registrableHost(hostOfKey(row.place_key))) {
      throw new BriefError('URL_WRONG_HOST');
    }
  } else if (row.kind === 'own_site' || row.kind === 'listen_topic') {
    if (!isOwnHost(url.hostname, await siteHostOf(domainId))) {
      throw new BriefError('URL_WRONG_HOST');
    }
  }
  return url.href;
}

/** Marks an open brief done. Throws BriefError NOT_FOUND, NOT_OPEN, URL_REQUIRED, URL_INVALID, URL_WRONG_HOST or URL_WRONG_THREAD. */
export async function markDone(
  domainId: string,
  briefId: string,
  resultUrl: string | null,
  now: Date,
): Promise<BriefView> {
  const row = await readBriefRow(domainId, briefId);
  if (!row) throw new BriefError('NOT_FOUND');
  if (row.status !== 'open') throw new BriefError('NOT_OPEN');
  const url = await checkResultUrl(row, resultUrl, domainId);
  const { rows } = await pool.query<BriefRow>(
    `UPDATE ai_briefs SET status = 'done', done_at = $3, result_url = $4
      WHERE id = $1 AND domain_id = $2 AND status = 'open'
      RETURNING ${BRIEF_COLUMNS}`,
    [briefId, domainId, now, url],
  );
  if (!rows[0]) throw new BriefError('NOT_OPEN');
  return viewOf(rows[0], now);
}

/** Closes an open brief. It still counts for the month. */
export async function dismiss(domainId: string, briefId: string, now: Date): Promise<BriefView> {
  const row = await readBriefRow(domainId, briefId);
  if (!row) throw new BriefError('NOT_FOUND');
  if (row.status !== 'open') throw new BriefError('NOT_OPEN');
  const { rows } = await pool.query<BriefRow>(
    `UPDATE ai_briefs SET status = 'dismissed', closed_at = $3
      WHERE id = $1 AND domain_id = $2 AND status = 'open'
      RETURNING ${BRIEF_COLUMNS}`,
    [briefId, domainId, now],
  );
  if (!rows[0]) throw new BriefError('NOT_OPEN');
  return viewOf(rows[0], now);
}
