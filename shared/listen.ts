/** Constants and URL keys of Listen (phase 3d). Shared by the server and the client. */

/** Topics that a job listens to. */
export const LISTEN_TOPICS = 10;
export const REDDIT_POSTS_PER_TOPIC = 9;
export const X_POSTS_PER_TOPIC = 6;
/** Posts of the last days. */
export const LISTEN_DAYS = 7;
/** AI-cited Reddit threads that go in as input. */
export const CITED_THREADS_MAX = 5;
export const THREAD_CARDS_MAX = 5;
/** Of the thread cards, at most this many are AI-cited threads. */
export const CITED_CARDS_MAX = 2;
export const TOPIC_CARDS_MAX = 3;
export const TOP_COMMENTS = 5;
export const COMMENT_CHARS = 500;
export const EXCERPT_CHARS = 1000;
/** The excerpt that the model reads. */
export const MODEL_EXCERPT_CHARS = 500;
export const FIT_CHARS = 160;
export const REPLY_POINTS_MIN = 3;
export const REPLY_POINTS_MAX = 5;
/** A job that runs longer than this fails. */
export const JOB_MAX_HOURS = 6;
/** A job waits this long for the build of the week. */
export const BUILD_WAIT_HOURS = 6;
/** Days that the text of a post is kept. */
export const POST_TEXT_DAYS = 90;
export const LISTEN_WEEKS_KEPT = 26;

export type ListenSource = 'reddit' | 'x';
export type ListenJobStatus = 'waiting' | 'collecting' | 'done' | 'failed' | 'skipped';

/** The model output after the rules. Stored in ai_listen_jobs.selection. */
export interface Selection {
  threads: { url: string; fit: string; promptIds: string[]; cited: boolean }[];
  topics: { title: string; question: string; postUrls: string[]; promptIds: string[] }[];
}

function parse(url: string): URL | null {
  try {
    return new URL(url.trim());
  } catch {
    return null;
  }
}

function isRedditHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'reddit.com' || h.endsWith('.reddit.com');
}

/** The path parts of a Reddit URL that starts with /r/<sub>/comments/<id>, else null. */
function redditParts(url: string): { sub: string; id: string; rest: string[] } | null {
  const u = parse(url);
  if (!u || !/^https?:$/.test(u.protocol) || !isRedditHost(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts.length < 4 || parts[0].toLowerCase() !== 'r' || parts[2].toLowerCase() !== 'comments') {
    return null;
  }
  return { sub: parts[1].toLowerCase(), id: parts[3].toLowerCase(), rest: parts.slice(4) };
}

/**
 * The key of a Reddit thread: https://www.reddit.com/r/<sub>/comments/<id>/.
 * Null for a share link (/s/) or a URL that is not a thread. A comment link
 * gives the key of its thread.
 */
export function redditThreadKey(url: string): string | null {
  const p = redditParts(url);
  if (!p || !p.sub || !p.id) return null;
  return `https://www.reddit.com/r/${p.sub}/comments/${p.id}/`;
}

/** The comment id of a permalink .../comments/<id>/<slug>/<commentId>/, else null. */
export function redditCommentId(url: string): string | null {
  const p = redditParts(url);
  if (!p || p.rest.length < 2) return null;
  return p.rest[1].toLowerCase();
}

const X_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
]);

/** The key of a post on X: https://x.com/<user>/status/<id>. Null for any other URL. */
export function xStatusKey(url: string): string | null {
  const u = parse(url);
  if (!u || !/^https?:$/.test(u.protocol) || !X_HOSTS.has(u.hostname.toLowerCase())) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts.length < 3 || parts[1].toLowerCase() !== 'status' || !/^\d+$/.test(parts[2]))
    return null;
  return `https://x.com/${parts[0].toLowerCase()}/status/${parts[2]}`;
}
