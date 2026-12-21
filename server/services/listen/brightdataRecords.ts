/**
 * Pure parsers for Bright Data records. The input is untrusted JSON: each record goes through Zod
 * safeParse and a bad record is dropped. The author fields of a record (user_posted and the like)
 * are never read, so no author can reach the output.
 * The field names follow the Bright Data docs of 2026-12-20 and the probe of 2026-12-21 (a Reddit post
 * has `locked_post` as a boolean and `archived` as the string "true" or "false"). Where a name is
 * not sure, the parser accepts the variants it may have.
 */
import { z } from 'zod';
import type { ListenSource } from '../../../shared/listen';

export interface ListenPost {
  source: ListenSource;
  url: string;
  community: string | null;
  title: string | null;
  text: string;
  score: number | null;
  comments: number | null;
  postedAt: Date | null;
  removed: boolean;
  locked: boolean;
  archived: boolean;
  nsfw: boolean;
  keyword: string | null;
  links: string[];
}

export interface ListenComment {
  postUrl: string;
  url: string | null;
  text: string;
  score: number | null;
}

// ---------- field readers ----------

/** A finite number, or a numeric string. Anything else is null. */
const num = z.preprocess((v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}, z.number().nullable());

const str = z.preprocess((v) => (typeof v === 'string' ? v : null), z.string().nullable());

/** true for true, 1, "true", "1"; everything else is false. */
const flag = z.preprocess((v) => v === true || v === 1 || v === 'true' || v === '1', z.boolean());

const nonEmpty = (s: string | null): string | null => (s && s.trim() !== '' ? s.trim() : null);
const first = (...values: (string | null | undefined)[]): string | null => {
  for (const v of values) {
    const t = nonEmpty(v ?? null);
    if (t) return t;
  }
  return null;
};
const firstNum = (...values: (number | null | undefined)[]): number | null => {
  for (const v of values) if (typeof v === 'number') return v;
  return null;
};

function toDate(value: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isHttpUrl(value: string): boolean {
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
}

const URL_IN_TEXT = /https?:\/\/[^\s<>()[\]"']+/g;

/** The external links of a post: the link field and the URLs in the text. Trailing punctuation is cut. */
function linksOf(linkField: string | null, text: string): string[] {
  const found = [linkField ?? '', ...(text.match(URL_IN_TEXT) ?? [])]
    .map((u) => u.trim().replace(/[.,;:!?]+$/, ''))
    .filter((u) => u !== '' && isHttpUrl(u));
  return Array.from(new Set(found));
}

const REMOVED_TEXT = new Set(['[removed]', '[deleted]']);

/** The name of a subreddit without a leading "r/" (any case), so a card never shows r/r/SEO. */
function communityName(value: string | null): string | null {
  return nonEmpty(value?.replace(/^\s*r\//i, '') ?? null);
}

/** A Bright Data list: a bare array, or an object with the list in `data`. Else empty. */
function recordsOf(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const data = (raw as { data?: unknown }).data;
    if (Array.isArray(data)) return data;
  }
  return [];
}

// ---------- Reddit posts ----------

const redditPostRecord = z.object({
  url: z.string().trim().min(1),
  title: str.optional(),
  description: str.optional(),
  selftext: str.optional(),
  body: str.optional(),
  num_comments: num.optional(),
  number_of_comments: num.optional(),
  comments_count: num.optional(),
  num_upvotes: num.optional(),
  score: num.optional(),
  upvotes: num.optional(),
  date_posted: str.optional(),
  created_at: str.optional(),
  posted_at: str.optional(),
  community_name: str.optional(),
  subreddit: str.optional(),
  community: str.optional(),
  external_url: str.optional(),
  keyword: str.optional(),
  /** The input of the request. In a discover by keyword it holds the post URL, not the keyword. */
  input: z.object({ keyword: str.optional() }).partial().nullish().catch(null),
  /** The keyword input of a discover by keyword (probe of 2026-12-21). */
  discovery_input: z.object({ keyword: str.optional() }).partial().nullish().catch(null),
  is_removed: flag.optional(),
  removed: flag.optional(),
  is_deleted: flag.optional(),
  locked_post: flag.optional(),
  is_locked: flag.optional(),
  locked: flag.optional(),
  is_archived: flag.optional(),
  archived: flag.optional(),
  is_nsfw: flag.optional(),
  nsfw: flag.optional(),
  over_18: flag.optional(),
});

export function parseRedditPosts(raw: unknown): ListenPost[] {
  const posts: ListenPost[] = [];
  for (const item of recordsOf(raw)) {
    const r = redditPostRecord.safeParse(item);
    if (!r.success) continue;
    const d = r.data;
    const rawText = first(d.description, d.selftext, d.body) ?? '';
    const removed =
      REMOVED_TEXT.has(rawText.toLowerCase()) || !!(d.is_removed || d.removed || d.is_deleted);
    const text = removed ? '' : rawText;
    posts.push({
      source: 'reddit',
      url: d.url,
      community: communityName(first(d.community_name, d.subreddit, d.community)),
      title: first(d.title),
      text,
      score: firstNum(d.num_upvotes, d.score, d.upvotes),
      comments: firstNum(d.num_comments, d.number_of_comments, d.comments_count),
      postedAt: toDate(first(d.date_posted, d.created_at, d.posted_at)),
      removed,
      locked: !!(d.locked_post || d.is_locked || d.locked),
      archived: !!(d.is_archived || d.archived),
      nsfw: !!(d.is_nsfw || d.nsfw || d.over_18),
      keyword: first(d.discovery_input?.keyword, d.input?.keyword, d.keyword),
      links: linksOf(first(d.external_url), text),
    });
  }
  return posts;
}

// ---------- X posts ----------

const xPostRecord = z.object({
  url: z.string().trim().min(1),
  description: str.optional(),
  text: str.optional(),
  likes: num.optional(),
  replies: num.optional(),
  date_posted: str.optional(),
  external_url: str.optional(),
});

export function parseXPosts(raw: unknown): ListenPost[] {
  const posts: ListenPost[] = [];
  for (const item of recordsOf(raw)) {
    const r = xPostRecord.safeParse(item);
    if (!r.success) continue;
    const d = r.data;
    const text = first(d.description, d.text) ?? '';
    posts.push({
      source: 'x',
      url: d.url,
      community: null,
      title: null,
      text,
      score: firstNum(d.likes),
      comments: firstNum(d.replies),
      postedAt: toDate(first(d.date_posted)),
      removed: false,
      locked: false,
      archived: false,
      nsfw: false,
      keyword: null,
      links: linksOf(first(d.external_url), text),
    });
  }
  return posts;
}

// ---------- Reddit comments ----------

const redditCommentRecord = z.object({
  post_url: z.string().trim().min(1),
  url: str.optional(),
  comment: str.optional(),
  text: str.optional(),
  num_upvotes: num.optional(),
  score: num.optional(),
});

export function parseRedditComments(raw: unknown): ListenComment[] {
  const comments: ListenComment[] = [];
  for (const item of recordsOf(raw)) {
    const r = redditCommentRecord.safeParse(item);
    if (!r.success) continue;
    const d = r.data;
    const text = first(d.comment, d.text);
    if (!text || REMOVED_TEXT.has(text.toLowerCase())) continue;
    comments.push({
      postUrl: d.post_url,
      url: first(d.url),
      text,
      score: firstNum(d.num_upvotes, d.score),
    });
  }
  return comments;
}

// ---------- SERP ----------

/** The links of the organic results. Ads and other blocks are not read. Order is kept, duplicates dropped. */
export function parseSerpLinks(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object') return [];
  const organic = (raw as { organic?: unknown }).organic;
  if (!Array.isArray(organic)) return [];
  const links: string[] = [];
  for (const item of organic) {
    const link = (item as { link?: unknown } | null)?.link;
    if (typeof link === 'string' && isHttpUrl(link.trim())) links.push(link.trim());
  }
  return Array.from(new Set(links));
}
