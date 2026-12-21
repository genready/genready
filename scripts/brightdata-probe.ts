/**
 * One-off probe: record the real shapes of Bright Data answers, to build the fixtures of Listen,
 * and check the inputs that production sends but that are not confirmed.
 *
 * Usage:
 *   BRIGHTDATA_API_KEY=... BRIGHTDATA_SERP_ZONE=... npx tsx scripts/brightdata-probe.ts <output-dir> [keyword] [thread-url]
 *
 * It sends what production sends (keyword discovery first, SERP as the fallback; 2026-12-21):
 * 1. 1 Reddit discover by keyword with the production input (keywordInput in brightdata.ts): how many posts, the
 *    span of their dates, and whether each record has `discovery_input.keyword` (the topic).
 * 2. The SERP fallback once: 1 Reddit SERP query (serpQuery, with the retries) and 1 collect by URL
 *    of up to 2 thread links it found: how many thread links, which flag fields a post has, and
 *    how many posts are of the last 7 days. Production runs it only when step 1 keeps no post.
 * 3. 1 comments trigger with the exact production input (commentsInput: days_back and
 *    COMMENTS_INPUT_LIMITS) for the thread-url, or for the post with the most comments. Give a
 *    thread with many comments: then the count shows if comment_limit is kept.
 * 4. 1 async reply check with the exact input of production (replyCheckCall) for one comment of
 *    that thread: is the comment in the answer, and how many records does it cost?
 * 5. 1 X SERP query and 1 X collect for the first X link of the result: the X fields, and any
 *    error code (is there a signal for a deleted post?).
 * It polls each snapshot and writes the raw downloads to <output-dir>. Use a folder outside the
 * repo: the raw files hold author names. Strip the author fields before a file becomes a fixture.
 * It prints counts, field names and error codes only. It never prints a record value, the key or
 * the zone. It imports no module that opens the database.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createBrightData,
  keywordInput,
  type BrightData,
  type DatasetCall,
} from '../server/services/listen/brightdata';
import {
  COMMENTS_INPUT_LIMITS,
  COMMENTS_LIMIT_CONFIRMED,
  commentsInput,
  replyCheckCall,
} from '../server/services/listen/commentsInput';
import { VendorError } from '../server/services/aiTracking/vendors/types';
import { parseSerpLinks } from '../server/services/listen/brightdataRecords';
import { SERP_SOURCES, serpQuery } from '../server/services/listen/serpSources';
import { LISTEN_DAYS, redditCommentId, redditThreadKey } from '../shared/listen';

const POLL_MS = 10_000;
const MAX_POLLS = 90;
const POSTS_ASKED = 2;
/** A query that failed recently can be asked again after 15 seconds, so wait 20. */
const SERP_RETRY_MS = 20_000;
const SERP_TRIES = 3;
const DAY_MS = 86_400_000;
/** The flag fields that the post parser reads (brightdataRecords.ts). */
const POST_FLAG_FIELDS = [
  'locked_post',
  'is_removed',
  'removed',
  'is_deleted',
  'is_locked',
  'locked',
  'is_archived',
  'archived',
  'is_nsfw',
  'nsfw',
  'over_18',
];

const outDir = process.argv[2];
const keyword = process.argv[3] ?? 'llms.txt';
const threadArg = process.argv[4];
const bd = createBrightData(process.env);

if (!bd || !outDir) {
  console.error('Set BRIGHTDATA_API_KEY and BRIGHTDATA_SERP_ZONE, and pass an output directory.');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

type Rec = Record<string, unknown>;

function recordsOf(raw: unknown): Rec[] {
  const list = Array.isArray(raw) ? raw : (raw as { data?: unknown } | null)?.data;
  return Array.isArray(list) ? list.filter((r): r is Rec => !!r && typeof r === 'object') : [];
}

function fieldNames(records: unknown): string[] {
  const names = new Set<string>();
  for (const r of recordsOf(records)) for (const k of Object.keys(r)) names.add(k);
  return [...names].sort();
}

/** The error codes of the records (labels of Bright Data, never a value of a post). */
function errorCodes(records: unknown): string[] {
  const codes = new Set<string>();
  for (const r of recordsOf(records)) {
    if (typeof r.error_code === 'string') codes.add(r.error_code);
  }
  return [...codes].sort();
}

function report(label: string, records: unknown): void {
  const count = recordsOf(records).length;
  console.log(`${label}: ${count} records; fields: ${fieldNames(records).join(', ') || '(none)'}`);
  const codes = errorCodes(records);
  if (codes.length > 0) console.log(`${label}: error codes: ${codes.join(', ')}`);
}

async function collect(
  client: BrightData,
  label: string,
  dataset: DatasetCall,
  inputs: Record<string, unknown>[],
): Promise<unknown> {
  const snapshot = await client.trigger(dataset, inputs);
  console.log(`${label}: triggered`);
  for (let i = 0; i < MAX_POLLS; i++) {
    const status = await client.progress(snapshot);
    if (status === 'failed') throw new Error(`${label}: the snapshot failed`);
    if (status === 'ready') {
      const records = await client.download(snapshot);
      writeFileSync(join(outDir, `${label}.json`), JSON.stringify(records, null, 2));
      report(label, records);
      return records;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`${label}: not ready after ${(MAX_POLLS * POLL_MS) / 60_000} minutes`);
}

const numberOf = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '')) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

function dateOf(r: Rec | undefined): Date | null {
  const v = r?.date_posted ?? r?.created_at ?? r?.posted_at;
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The comment count of a post record, by the field names that the parser reads. */
function commentCountOf(r: Rec | undefined): number | null {
  return (
    numberOf(r?.num_comments) ?? numberOf(r?.number_of_comments) ?? numberOf(r?.comments_count)
  );
}

/** One SERP query. On 'rate_limited' it waits 20 s and asks again, at most 3 tries. Prints the try count. */
async function serpTries(client: BrightData, label: string, query: string): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      const raw = await client.serp(query);
      console.log(`${label}: answered on try ${attempt} of ${SERP_TRIES}`);
      return raw;
    } catch (err) {
      const limited = err instanceof VendorError && err.kind === 'rate_limited';
      if (!limited || attempt >= SERP_TRIES) {
        console.log(`${label}: failed on try ${attempt} of ${SERP_TRIES}`);
        throw err;
      }
      console.log(`${label}: rate limited on try ${attempt}, wait ${SERP_RETRY_MS / 1000} s`);
      await new Promise((r) => setTimeout(r, SERP_RETRY_MS));
    }
  }
}

/** 1 SERP query of production for the keyword. Returns the normalized links of the source. */
async function serpLinks(client: BrightData, source: 'reddit' | 'x'): Promise<string[]> {
  const raw = await serpTries(client, `serp-${source}`, serpQuery(source, keyword));
  writeFileSync(join(outDir, `serp-${source}.json`), JSON.stringify(raw, null, 2));
  const organic = (raw as { organic?: unknown } | null)?.organic;
  const { key, perKeyword } = SERP_SOURCES[source];
  const links = parseSerpLinks(raw)
    .map((link) => key(link))
    .filter((k): k is string => k !== null);
  const kept = [...new Set(links)].slice(0, perKeyword);
  console.log(
    `serp-${source}: top-level keys: ${Object.keys((raw as object) ?? {}).join(', ')}; organic: ${
      Array.isArray(organic) ? organic.length : 0
    }; organic fields: ${fieldNames(organic).join(', ') || '(none)'}; ${source} links kept: ${kept.length}`,
  );
  return kept;
}

/** The day of a date, for the date span. A date is not an author field. */
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The Reddit discover by keyword of production. Prints the count, the span of the post dates and
 * whether the records carry `discovery_input.keyword`. A failed snapshot prints its label and returns [].
 */
async function probeKeyword(client: BrightData): Promise<Rec[]> {
  let posts: Rec[];
  try {
    posts = recordsOf(
      await collect(client, 'reddit-keyword', 'reddit_posts_keyword', [keywordInput(keyword)]),
    );
  } catch (err) {
    console.log(`reddit-keyword: ${err instanceof Error ? err.message : 'failed'}`);
    console.log('reddit-keyword: production would run the SERP fallback');
    return [];
  }
  if (posts.length === 0) {
    console.log('reddit-keyword: 0 records; production would run the SERP fallback');
    return [];
  }
  const dates = posts
    .map((p) => dateOf(p))
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime());
  const span =
    dates.length > 0 ? `${dayOf(dates[0])} to ${dayOf(dates[dates.length - 1])}` : 'none';
  console.log(`reddit-keyword: ${posts.length} posts; dates ${span} (${dates.length} with a date)`);
  const withInput = posts.filter((p) => {
    const input = p.discovery_input as { keyword?: unknown } | null | undefined;
    return typeof input?.keyword === 'string';
  });
  const same = withInput.filter(
    (p) =>
      (p.discovery_input as { keyword: string }).keyword.trim().toLowerCase() ===
      keyword.toLowerCase(),
  );
  console.log(
    `reddit-keyword: discovery_input.keyword present in ${withInput.length} of ${posts.length}; equal to the sent keyword in ${same.length}`,
  );
  const from = Date.now() - LISTEN_DAYS * DAY_MS;
  const recent = posts.filter((p) => (dateOf(p)?.getTime() ?? 0) >= from).length;
  console.log(
    `reddit-keyword: posted in the last ${LISTEN_DAYS} days: ${recent} of ${posts.length}`,
  );
  return posts;
}

/** The SERP fallback of production: Reddit SERP, then 1 collect by URL of the thread links. */
async function probePosts(client: BrightData): Promise<Rec[]> {
  const threads = (await serpLinks(client, 'reddit')).slice(0, POSTS_ASKED);
  if (threads.length === 0) {
    console.log('reddit-posts: skipped, the SERP result has no thread link');
    return [];
  }
  const posts = recordsOf(
    await collect(
      client,
      'reddit-posts',
      'reddit_posts_url',
      threads.map((url) => ({ url })),
    ),
  );
  const fields = new Set(fieldNames(posts));
  const present = POST_FLAG_FIELDS.filter((f) => fields.has(f));
  const missing = POST_FLAG_FIELDS.filter((f) => !fields.has(f));
  console.log(`reddit-posts: flag fields present: ${present.join(', ') || '(none)'}`);
  console.log(`reddit-posts: flag fields missing: ${missing.join(', ') || '(none)'}`);
  const from = Date.now() - LISTEN_DAYS * DAY_MS;
  const recent = posts.filter((p) => (dateOf(p)?.getTime() ?? 0) >= from).length;
  console.log(
    `reddit-posts: posted in the last ${LISTEN_DAYS} days: ${recent} of ${posts.length} (the others are dropped)`,
  );
  return posts;
}

/** The comments request of production for one thread. Returns the records. */
async function probeComments(
  client: BrightData,
  posts: Rec[],
): Promise<{
  records: Rec[];
  thread: string;
  stat: { comments: number | null; postedAt: Date | null };
} | null> {
  const byComments = [...posts].sort(
    (a, b) => (commentCountOf(b) ?? -1) - (commentCountOf(a) ?? -1),
  );
  const source = threadArg ?? (typeof byComments[0]?.url === 'string' ? byComments[0].url : null);
  const thread = source ? redditThreadKey(source) : null;
  if (!thread) {
    console.log('reddit-comments: skipped, no thread url');
    return null;
  }
  const post = posts.find((p) => typeof p.url === 'string' && redditThreadKey(p.url) === thread);
  const stat = { comments: commentCountOf(post), postedAt: dateOf(post) };
  const now = new Date();
  const input = commentsInput(thread, stat.postedAt, now);
  console.log(
    `reddit-comments: input fields: ${Object.keys(input).join(', ')}; days_back ${String(input.days_back)}; thread comments (post record) ${stat.comments ?? 'unknown'}`,
  );
  const records = recordsOf(
    await collect(client, 'reddit-comments', 'reddit_comments_url', [input]),
  );
  const limit = COMMENTS_INPUT_LIMITS.comment_limit;
  const kept = records.length <= limit ? 'yes (or the thread is small)' : 'NO';
  console.log(
    `reddit-comments: comment_limit kept: ${kept} (asked ${limit}, got ${records.length}); COMMENTS_LIMIT_CONFIRMED is ${String(COMMENTS_LIMIT_CONFIRMED)}`,
  );
  return { records, thread, stat };
}

/** One async reply check with the input of production, for one comment of the thread. */
async function probeReplyCheck(
  client: BrightData,
  comments: Rec[],
  stat: { comments: number | null; postedAt: Date | null },
): Promise<void> {
  const commentUrl = comments
    .map((c) => c.url)
    .find((u): u is string => typeof u === 'string' && redditCommentId(u) !== null);
  if (!commentUrl) {
    console.log('reply-check: skipped, no comment url with a comment id');
    return;
  }
  const call = replyCheckCall(commentUrl, stat, new Date());
  if (!call) {
    console.log('reply-check: skipped, no call in production for this url');
    return;
  }
  const records = recordsOf(await collect(client, 'reply-check', call.dataset, call.inputs));
  const id = redditCommentId(commentUrl);
  const found = records.some((r) => typeof r.url === 'string' && redditCommentId(r.url) === id);
  console.log(
    `reply-check: the comment is in the answer: ${found ? 'yes' : 'NO'}; records ${records.length}, estimate ${call.estimate}`,
  );
}

async function probeX(client: BrightData): Promise<void> {
  const [xUrl] = await serpLinks(client, 'x');
  if (xUrl) {
    await collect(client, 'x-posts', 'x_posts_url', [{ url: xUrl }]);
  } else {
    console.log('x-posts: skipped, the SERP result has no X post link');
  }
}

async function main(client: BrightData): Promise<void> {
  const keywordPosts = await probeKeyword(client);
  // The fallback runs once in the probe, also when the keyword call found posts, to see it work.
  let fallbackPosts: Rec[] = [];
  try {
    fallbackPosts = await probePosts(client);
  } catch (err) {
    console.log(`serp fallback: ${err instanceof Error ? err.message : 'failed'}`);
  }
  const posts = [...keywordPosts, ...fallbackPosts];
  const comments = await probeComments(client, posts);
  if (comments) await probeReplyCheck(client, comments.records, comments.stat);
  await probeX(client);
}

main(bd).catch((err: unknown) => {
  // A VendorError message has the call name and the status only.
  console.error(err instanceof Error ? err.message : 'probe failed');
  process.exit(1);
});
