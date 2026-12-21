/**
 * The rules of a reply plan (phase 3d): which points of the model stay, and the fixed text that
 * the server sets. Pure: no database. The model writes the points. This file keeps the rules that
 * a prompt cannot promise: no link, no em dash, no hype, the brand at most once.
 */
import { z } from 'zod';
import { briefContentSchema, type BriefContent } from '../../../shared/aiGapTypes';
import { REPLY_POINTS_MAX, REPLY_POINTS_MIN, redditThreadKey } from '../../../shared/listen';
import { namesBrand } from '../aiGaps/brandMatch';

/** Phrases of mail and sales copy that the pitch and the reply points must not hold. */
export const FILLER =
  /hope this (email )?finds you|i wanted to reach out|game.?changer|revolutioni[sz]e|cutting.?edge|leverage|synergy|delve/i;
const HYPE = new RegExp(
  `${FILLER.source}|\\b(?:best|amazing|check out|sign up|try it|must-have)\\b`,
  'i',
);

/** The fixed norms of a reply. The server sets them: the model never writes them. */
export const REPLY_NORMS = [
  'Answer the question first.',
  'Say that you work for the brand when you name it.',
  'Do not add a link to your site.',
];

const ANY_URL = /https?:\/\//i;
/** A bare host: a name, a dot and a TLD that people use. "Node.js" and "e.g." are not hosts. */
const BARE_HOST =
  /(?<![\p{L}\p{N}-])(?:[a-z0-9-]+\.)+(?:com|net|org|io|ai|co|dev|app|me|ly|to|xyz|info|biz|us|uk|de|eu|tv|gg|so|sh|cc|fm|ws|ca|au|in|fr|nl|ru|ch|se|no|es|it|pl|br|jp|cn|online|site|tech|cloud|page|link)(?![\p{L}\p{N}-])/iu;
const EM_DASH = /[—–]/;
/** A point longer than this is dropped. */
const POINT_MAX_CHARS = 400;

const bareHost = (host: string): string =>
  host
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');

/** The labels that one point breaks, in a fixed order. Empty means the point is clean. */
function pointProblems(point: string, siteHost: string): string[] {
  if (point.trim() === '') return ['blank'];
  if (point.length > POINT_MAX_CHARS) return ['too_long'];
  const problems: string[] = [];
  if (ANY_URL.test(point) || BARE_HOST.test(point)) problems.push('url');
  const host = bareHost(siteHost);
  if (host !== '' && point.toLowerCase().includes(host)) problems.push('site_host');
  if (EM_DASH.test(point)) problems.push('em_dash');
  if (HYPE.test(point)) problems.push('hype');
  return problems;
}

/**
 * Applies the rules to the points of a reply. A blank point, a point over 400 characters, and a
 * point with a link, the site host, a dash or a hype word are dropped. Of the points that name the brand, only the first stays. `too_few` when fewer
 * than REPLY_POINTS_MIN stay. The problems are labels, never text of the model.
 */
export function replyProblems(
  points: readonly string[],
  brandNames: readonly string[],
  siteHost: string,
): { kept: string[]; problems: string[] } {
  const problems = new Set<string>();
  const clean: string[] = [];
  for (const point of points) {
    const found = pointProblems(point, siteHost);
    if (found.length === 0) clean.push(point);
    else found.forEach((label) => problems.add(label));
  }
  let brandSeen = false;
  const kept = clean.filter((point) => {
    if (!namesBrand(point, brandNames)) return true;
    if (!brandSeen) {
      brandSeen = true;
      return true;
    }
    problems.add('brand_twice');
    return false;
  });
  if (kept.length < REPLY_POINTS_MIN) problems.add('too_few');
  return { kept, problems: [...problems] };
}

const SUBREDDIT = /^[a-z0-9_]{1,50}$/;

/** The rules page of the community of a Reddit thread. Null for X and for any other key. */
export function rulesUrlOf(placeKey: string): string | null {
  const key = redditThreadKey(placeKey);
  const sub = key?.split('/')[4];
  return sub && SUBREDDIT.test(sub) ? `https://www.reddit.com/r/${sub}/about/rules` : null;
}

/** What the model writes for a thread: the points are checked after the parse. */
const threadAnswer = z.object({
  kind: z.literal('listen_thread'),
  summary: z.string().max(600),
  missing: z.array(z.string().max(600)).max(10),
  // A long point is dropped by replyProblems, so it does not fail the whole answer.
  points: z.array(z.string()).max(20),
});

/**
 * The plan of a thread from the answer of the model, or the labels of what is wrong. The server
 * sets the norms and the rules URL. At most REPLY_POINTS_MAX points stay.
 */
export function finishThreadBrief(
  answer: string,
  input: { placeKey: string; brandNames: readonly string[]; siteHost: string },
): { brief: BriefContent } | { problems: string[] } {
  let parsed: z.infer<typeof threadAnswer>;
  try {
    parsed = threadAnswer.parse(JSON.parse(answer));
  } catch (err) {
    if (err instanceof SyntaxError || err instanceof z.ZodError)
      return { problems: ['invalid_shape'] };
    throw err;
  }
  const { kept, problems } = replyProblems(parsed.points, input.brandNames, input.siteHost);
  if (problems.includes('too_few')) return { problems };
  const content = {
    kind: 'listen_thread' as const,
    summary: parsed.summary,
    missing: parsed.missing,
    points: kept.slice(0, REPLY_POINTS_MAX),
    rulesUrl: rulesUrlOf(input.placeKey),
    norms: REPLY_NORMS,
  };
  const checked = briefContentSchema.safeParse(content);
  return checked.success ? { brief: checked.data } : { problems: ['invalid_shape'] };
}
