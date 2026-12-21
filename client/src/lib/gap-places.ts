/**
 * Names and labels of the places in "Where to add your site" (the gap list).
 * Pure helpers, no React, so each rule has its own test.
 */
import type { GapKind } from '@shared/aiGaps';
import type { GapPlace } from '@shared/aiGapTypes';

const PLATFORMS: Record<string, { name: string; noun: string }> = {
  'youtube.com': { name: 'YouTube', noun: 'videos' },
  'reddit.com': { name: 'Reddit', noun: 'threads' },
  'quora.com': { name: 'Quora', noun: 'questions' },
  'linkedin.com': { name: 'LinkedIn', noun: 'posts' },
  'x.com': { name: 'X', noun: 'posts' },
  'twitter.com': { name: 'X', noun: 'posts' },
  'tiktok.com': { name: 'TikTok', noun: 'videos' },
  'instagram.com': { name: 'Instagram', noun: 'posts' },
  'facebook.com': { name: 'Facebook', noun: 'posts' },
  'medium.com': { name: 'Medium', noun: 'articles' },
  'github.com': { name: 'GitHub', noun: 'pages' },
  'producthunt.com': { name: 'Product Hunt', noun: 'pages' },
  'g2.com': { name: 'G2', noun: 'pages' },
  'capterra.com': { name: 'Capterra', noun: 'pages' },
  'trustpilot.com': { name: 'Trustpilot', noun: 'pages' },
};

const SHORT_URL_MAX = 70;

/** "YouTube" for youtube.com. A host that is not a known platform shows as it is. */
export function platformName(host: string): string {
  return PLATFORMS[host]?.name ?? host;
}

/** What the cited links of a platform are: "videos", "threads", "pages". */
export function linkNoun(host: string): string {
  return PLATFORMS[host]?.noun ?? 'pages';
}

/** The ends that sites add to a page title: " - Reddit", " : r/VideoEditing", " | by Name". */
const TITLE_ENDS = [
  /\s+[-|:·]\s+(?:Reddit|Quora|Medium|YouTube|GitHub)\s*$/i,
  /\s+:\s+r\/\w+\s*$/i,
  /\s+\|\s+by\s+[^|]+$/i,
];
/** The start that GitHub adds: "GitHub - owner/repo: ...". */
const TITLE_START = /^GitHub\s+-\s+/i;

function trimTitle(title: string): string {
  let text = title.trim().replace(TITLE_START, '');
  for (let changed = true; changed;) {
    const before = text;
    for (const end of TITLE_ENDS) text = text.replace(end, '');
    changed = text !== before;
  }
  return text.trim();
}

/** Link text that asks for a click and does not name the page. */
const CALL_TO_ACTION = /^(?:visit|try|explore|learn more|read more|click here|go to)\b/i;

/**
 * The title of a cited link, or null when the link text does not name the page:
 * empty text, a call to action ("Visit HeyGen"), or only the site name ("Medium").
 */
export function linkTitle(title: string | null, host: string): string | null {
  const clean = trimTitle(title ?? '');
  if (!clean || CALL_TO_ACTION.test(clean)) return null;
  const lower = clean.toLowerCase();
  if (lower === host.toLowerCase() || lower === platformName(host).toLowerCase()) return null;
  return clean;
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** "youtube.com/watch?v=abc": the host without www, the path and the query, at most 70 characters. */
export function shortUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const text = `${parsed.host.replace(/^www\./, '')}${decodePath(parsed.pathname).replace(/\/+$/, '')}${parsed.search}`;
  return text.length > SHORT_URL_MAX ? `${text.slice(0, SHORT_URL_MAX - 3)}...` : text;
}

/** The name of a place: the platform name, else the page title, else the host. */
export function placeName(place: { kind: GapKind; host: string; title: string | null }): string {
  if (place.kind === 'platform') return platformName(place.host);
  // A topic has no host, and its title is the idea, so it is shown as it is.
  if (place.kind === 'listen_topic') return place.title ?? '';
  return linkTitle(place.title, place.host) ?? place.host;
}

/** The button text: what the user gets, and how to open it when it is ready. */
export function actionLabels(kind: GapKind, host: string): { get: string; open: string } {
  if (kind === 'article') return { get: 'Get a pitch email', open: 'Open the pitch email' };
  if (kind === 'listen_thread') return { get: 'Get reply points', open: 'Open the reply points' };
  if (kind === 'own_site' || kind === 'listen_topic')
    return { get: 'Get a page outline', open: 'Open the outline' };
  const video = linkNoun(host) === 'videos';
  return { get: video ? 'Get 3 video ideas' : 'Get 3 post ideas', open: 'Open the ideas' };
}

const DAY_MS = 86_400_000;

/**
 * The line under the name of a Listen card: "r/saas · 3 days ago" or "X · 1 day ago".
 * A post without a date shows the place only.
 */
export function listenMeta(
  listen: NonNullable<GapPlace['listen']>,
  now: Date = new Date(),
): string {
  const place = listen.source === 'x' ? 'X' : listen.community ? `r/${listen.community}` : 'Reddit';
  const posted = listen.postedAt ? Date.parse(listen.postedAt) : NaN;
  if (Number.isNaN(posted)) return place;
  const days = Math.floor(Math.max(0, now.getTime() - posted) / DAY_MS);
  const age = days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
  return `${place} · ${age}`;
}
