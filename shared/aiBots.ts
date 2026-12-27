/** AI bot catalog, visit outcome rule and status text (phase 4). Shared by the server and the client. */

export type AiBotGroup = 'answers' | 'search' | 'training' | 'engines';
export type IpListId =
  | 'gptbot'
  | 'oai-searchbot'
  | 'chatgpt-user'
  | 'perplexitybot'
  | 'perplexity-user'
  | 'anthropic'
  | 'ccbot'
  | 'googlebot'
  | 'bingbot'
  | 'duckassistbot'
  | 'mistralai-user'
  | 'applebot'
  | 'amazonbot';

export interface AiBot {
  /** The user agent token. */
  id: string;
  label: string;
  group: AiBotGroup;
  /** The published IP list that proves the bot, or null when the operator publishes none. */
  ipList: IpListId | null;
}

function bot(id: string, label: string, group: AiBotGroup, ipList: IpListId | null): AiBot {
  return { id, label, group, ipList };
}

/**
 * No token is a part of another token. A user agent with two tokens is the bot that comes first
 * in this list, so the order matters for it.
 */
export const AI_BOT_CATALOG: readonly AiBot[] = [
  bot('ChatGPT-User', 'ChatGPT', 'answers', 'chatgpt-user'),
  bot('Claude-User', 'Claude', 'answers', 'anthropic'),
  bot('Perplexity-User', 'Perplexity', 'answers', 'perplexity-user'),
  bot('DuckAssistBot', 'DuckAssist', 'answers', 'duckassistbot'),
  bot('MistralAI-User', 'Mistral', 'answers', 'mistralai-user'),
  bot('OAI-SearchBot', 'OpenAI', 'search', 'oai-searchbot'),
  bot('Claude-SearchBot', 'Claude', 'search', 'anthropic'),
  bot('PerplexityBot', 'Perplexity', 'search', 'perplexitybot'),
  bot('Applebot', 'Apple', 'search', 'applebot'),
  bot('GPTBot', 'GPTBot', 'training', 'gptbot'),
  bot('ClaudeBot', 'ClaudeBot', 'training', 'anthropic'),
  bot('CCBot', 'Common Crawl', 'training', 'ccbot'),
  bot('meta-externalagent', 'Meta', 'training', null),
  bot('Amazonbot', 'Amazon', 'training', 'amazonbot'),
  bot('Bytespider', 'ByteDance', 'training', null),
  bot('Googlebot', 'Googlebot', 'engines', 'googlebot'),
  bot('bingbot', 'Bingbot', 'engines', 'bingbot'),
];

export function botById(id: string): AiBot | undefined {
  return AI_BOT_CATALOG.find((b) => b.id === id);
}

const TOKENS = AI_BOT_CATALOG.map((b) => ({ bot: b, token: b.id.toLowerCase() }));

/** The bot whose token is in the user agent. */
export function matchBot(userAgent: string): AiBot | null {
  const ua = userAgent.toLowerCase();
  return TOKENS.find((t) => ua.includes(t.token))?.bot ?? null;
}

export type Outcome = 'read' | 'refused' | 'not_found' | 'server_error';

/** Content types of Cloudflare that stand for a page. */
const PAGE_TYPES = new Set(['html', 'txt', 'empty', '']);
const MEDIA_PATH =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|css|js|mjs|woff2?|ttf|otf|eot|mp3|wav|ogg|mp4|webm|mov|map|zip|gz|tar|rar|7z)$/;
const REFUSED_STATUSES = new Set([401, 403, 429, 451]);

function cleanPath(path: string): string {
  return path.split(/[?#]/)[0].toLowerCase();
}

/**
 * What a bot request means for the site owner, or null when the request is no visit
 * to a page (media, scripts, redirects, Cloudflare paths, a missing robots.txt).
 */
export function outcomeOf(r: {
  status: number;
  contentType: string;
  path: string;
}): Outcome | null {
  const path = cleanPath(r.path);
  if (path.startsWith('/cdn-cgi/') || MEDIA_PATH.test(path)) return null;
  if (!PAGE_TYPES.has(r.contentType)) return null;
  if (path === '/robots.txt') return REFUSED_STATUSES.has(r.status) ? 'refused' : null;
  if (r.status === 200) return r.contentType === 'html' ? 'read' : null;
  if (r.status === 304) return 'read';
  if (REFUSED_STATUSES.has(r.status)) return 'refused';
  if (r.status === 404 || r.status === 410) return 'not_found';
  if (r.status >= 500 && r.status <= 599) return 'server_error';
  return null;
}

const STATUS_TEXT: Record<number, string> = {
  401: 'refused (error 401: login required)',
  403: 'refused (error 403: access forbidden)',
  404: 'The page does not exist (error 404: not found)',
  410: 'The page was removed (error 410: gone)',
  429: 'told to slow down (error 429: too many requests)',
  451: 'refused (error 451: unavailable for legal reasons)',
};

/** Words first, the code in brackets. */
export function statusText(status: number): string {
  const known = STATUS_TEXT[status];
  if (known) return known;
  if (status >= 500 && status <= 599)
    return `The site failed to answer (error ${status}: server error)`;
  return `The site answered with an error (error ${status})`;
}

/** Full UTC days that the screen shows. */
export const SCREEN_DAYS = 28;
/** Days of the refusal warning. */
export const WARNING_DAYS = 7;
/** The warning needs at least this many refused visits. */
export const WARNING_MIN_REFUSED = 10;
/** The warning needs at least this share of refused visits. */
export const WARNING_MIN_SHARE = 0.2;
export const MAX_FIX_PAGES = 20;
export const MAX_UNSCANNED_PAGES = 5;
/** Page rows that the job stores for a domain in a day. */
export const PAGE_ROWS_PER_DAY = 2000;
export const FIRST_LOAD_DAYS = 30;
export const PAGE_ROWS_KEPT_DAYS = 90;
export const TOTALS_KEPT_MONTHS = 16;
/** Days after a lost plan when all data is deleted. */
export const LOST_PLAN_DAYS = 90;
/** A day is an estimate when more than this share of its visits come from sampled rows. */
export const ESTIMATE_SHARE = 0.1;
