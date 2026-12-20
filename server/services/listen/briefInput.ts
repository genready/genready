/**
 * The input of the plan of a Listen card (phase 3d): the thread with its top comments, or the
 * posts of a topic. It does not fetch a page: the posts were stored by the weekly job.
 * Text of posts and comments is untrusted. briefWriter puts it in the data tag.
 * It reads the database through its own small queries, so briefs.ts can import it without a cycle.
 */
import { pool } from '../../db';
import { GAP_WINDOW_DAYS } from '../../../shared/aiGaps';
import {
  COMMENT_CHARS,
  MODEL_EXCERPT_CHARS,
  TOP_COMMENTS,
  redditThreadKey,
  xStatusKey,
} from '../../../shared/listen';
import { addDays, todayUtc } from '../aiTracking/schedule';
import { pageAddress } from '../aiTracking/draft';
import { collectSetupInputs } from '../aiTracking/setupInputs';
import type { BriefInput, ListenPostInput } from '../aiGaps/briefWriter';
import type { GapRow } from '../aiGaps/briefs';

const MAX_PROMPTS = 10;
const MAX_EXCERPTS = 3;
const ANSWER_EXCERPT_CHARS = 600;
const MAX_CITATION_ROWS = 1000;

interface PostRow {
  url: string;
  community: string | null;
  title: string | null;
  excerpt: string | null;
  top_comments: unknown;
}

/** The stored comments: `[{ text, score }]`. Anything else is dropped. */
function commentsOf(value: unknown): ListenPostInput['topComments'] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item) => {
      const c = item as { text?: unknown; score?: unknown } | null;
      if (!c || typeof c.text !== 'string' || c.text.trim() === '') return [];
      const score = typeof c.score === 'number' && Number.isFinite(c.score) ? c.score : null;
      return [{ text: c.text.slice(0, COMMENT_CHARS), score }];
    })
    .slice(0, TOP_COMMENTS);
}

/** The newest stored post of each URL, in the order of `urls`. A URL without a post is left out. */
async function readPosts(domainId: string, urls: readonly string[]): Promise<ListenPostInput[]> {
  if (urls.length === 0) return [];
  const { rows } = await pool.query<PostRow>(
    `SELECT DISTINCT ON (url) url, community, title, excerpt, top_comments
       FROM ai_listen_posts
      WHERE domain_id = $1 AND url = ANY($2::text[])
      ORDER BY url, week_start DESC`,
    [domainId, [...urls]],
  );
  const byUrl = new Map(rows.map((row) => [row.url, row]));
  return urls.flatMap((url) => {
    const row = byUrl.get(url);
    if (!row) return [];
    return [
      {
        url: row.url,
        community: row.community,
        title: row.title,
        excerpt: (row.excerpt ?? '').slice(0, MODEL_EXCERPT_CHARS),
        topComments: commentsOf(row.top_comments),
      },
    ];
  });
}

interface Cited {
  run_id: string;
  engine: string;
  url: string;
  excerpt: string | null;
}

const threadKeyOf = (url: string): string | null => redditThreadKey(url) ?? xStatusKey(url);

/**
 * The answers that cite the thread and do not name the brand (the 3b rule), as 3b excerpts.
 * AI cites a thread with a slug or a comment, so the URL decides by thread key, not by equality.
 */
async function readThreadCitations(
  domainId: string,
  promptIds: readonly string[],
  threadKey: string,
  now: Date,
): Promise<Cited[]> {
  const id = redditThreadKey(threadKey)?.split('/')[6];
  if (!id || promptIds.length === 0) return [];
  const { rows } = await pool.query<Cited>(
    `SELECT r.id AS run_id, r.engine, u.url, left(t.text, ${ANSWER_EXCERPT_CHARS}) AS excerpt
       FROM ai_tracking_runs r
       JOIN ai_answer_sources s ON s.run_id = r.id
       JOIN ai_source_urls u ON u.id = s.source_url_id
       LEFT JOIN ai_answer_texts t ON t.run_id = r.id
      WHERE r.domain_id = $1 AND r.prompt_id = ANY($2::uuid[])
        AND r.kind = 'track' AND r.status = 'done'
        AND r.run_date > $3::date AND r.mentioned IS NOT TRUE
        AND (u.host = 'reddit.com' OR u.host LIKE '%.reddit.com')
        AND u.url ILIKE '%/comments/' || $4 || '%'
      ORDER BY r.run_date DESC, r.id
      LIMIT ${MAX_CITATION_ROWS}`,
    [domainId, [...promptIds], addDays(todayUtc(now), -GAP_WINDOW_DAYS), id],
  );
  return rows.filter((row) => threadKeyOf(row.url) === threadKey);
}

async function readPromptTexts(ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { rows } = await pool.query<{ id: string; text: string }>(
    'SELECT id, text FROM ai_tracking_prompts WHERE id = ANY($1::uuid[])',
    [[...ids]],
  );
  const byId = new Map(rows.map((row) => [row.id, row.text]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

async function readBrandNames(domainId: string): Promise<string[]> {
  const { rows } = await pool.query<{ brand_names: string[] | null }>(
    'SELECT brand_names FROM ai_tracking_profiles WHERE domain_id = $1',
    [domainId],
  );
  return rows[0]?.brand_names ?? [];
}

/**
 * The input of the plan of a Listen card. A thread: its post with the top comments, and for a
 * thread that AI cites, the 3b answer excerpts. A topic: the posts of `exampleUrls`.
 */
export async function listenBriefInput(
  userId: string,
  domainId: string,
  row: GapRow,
  now: Date,
): Promise<BriefInput> {
  const isThread = row.kind === 'listen_thread';
  const promptIds = row.prompt_ids.slice(0, MAX_PROMPTS);
  const cited = isThread && row.answers > 0;
  const [prompts, posts, brandNames, site, citations] = await Promise.all([
    readPromptTexts(promptIds),
    readPosts(domainId, isThread ? [row.place_key] : row.example_urls),
    readBrandNames(domainId),
    collectSetupInputs(userId, domainId, { useSearchConsole: false }),
    cited ? readThreadCitations(domainId, promptIds, row.place_key, now) : Promise.resolve([]),
  ]);
  const runs = new Map<string, Cited>();
  for (const citation of citations)
    if (!runs.has(citation.run_id)) runs.set(citation.run_id, citation);
  const answers = [...runs.values()];
  return {
    kind: row.kind as BriefInput['kind'],
    place: { placeKey: row.place_key, title: row.title, exampleUrls: row.example_urls },
    prompts,
    answerExcerpts: answers
      .map((a) => (a.excerpt ?? '').trim().slice(0, ANSWER_EXCERPT_CHARS))
      .filter((excerpt) => excerpt !== '')
      .slice(0, MAX_EXCERPTS),
    engines: [...new Set(answers.map((a) => a.engine))].sort(),
    answerCount: row.answers,
    brandNames,
    // The Search Console queries never go to the model.
    siteInputs: {
      hostname: site.hostname,
      displayName: site.displayName,
      pages: site.pages.map((p) => ({ ...p, url: pageAddress(p.url) })),
    },
    pageText: null,
    posts,
    note: row.note,
    siteHost: site.hostname,
  };
}
