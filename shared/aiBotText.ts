/**
 * What the AI bot visits of a site mean, in words. The dashboard (client/src/lib/ai-bots.ts) and
 * the MCP tool (server/mcp/aiBotTools.ts) use the same texts. An error number never stands alone:
 * every status goes through `statusText`.
 */
import { SCREEN_DAYS, WARNING_DAYS, botById, statusText, type AiBotGroup } from './aiBots';
import type {
  AiBotLine,
  AiBotProblem,
  AiBotRefusedBy,
  AiBotView,
  AiBotWarning,
} from './aiBotTypes';
import { formatCount, plural } from './numberText';

export const AI_BOT_TEXT = {
  accessLost: 'Cloudflare access ended, so GenReady cannot load new visits.',
  verifyFirst: 'Verify this site first. GenReady shows bot visits only for sites that you own.',
  linking: 'GenReady is looking for this site in your Cloudflare account.',
  stillLoading: 'GenReady is still loading older days. The numbers grow until it is done.',
  paused: 'This site is paused, so GenReady does not load new visits.',
  noTraffic:
    'This site does not send its traffic through Cloudflare, so there are no visits to show. To change that, set its DNS record to "Proxied" in Cloudflare.',
  syncError: 'The last update from Cloudflare did not work.',
  fixTitle: 'Fix these first',
  fixNone: 'No known problems on the pages that these bots visited.',
} as const;

export const GROUP_TITLES: readonly { group: AiBotGroup; title: string }[] = [
  { group: 'answers', title: 'Answers a user now' },
  { group: 'search', title: 'AI search' },
  { group: 'training', title: 'Training' },
  { group: 'engines', title: 'Google and Bing' },
];

// --- States ---

/** Only a run of the server ends these states, and it skips a paused site. */
export function waitsInPause({ state, paused }: Pick<AiBotView, 'state' | 'paused'>): boolean {
  return paused && ['linking', 'no_zone', 'loading', 'load_failed'].includes(state);
}

// --- Dates ---

/**
 * "Oct 14" for the last day of old numbers, with the year when it is not this year. Null while
 * the numbers are current: then the texts say "last 28 days".
 */
export function oldEndOf(
  { outdated, range }: Pick<AiBotView, 'outdated' | 'range'>,
  now: Date = new Date(),
): string | null {
  if (!outdated || !range) return null;
  const end = new Date(`${range.end}T00:00:00Z`);
  const sameYear = end.getUTCFullYear() === now.getUTCFullYear();
  return end.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  });
}

export function windowText(oldEnd: string | null): string {
  return oldEnd ? `${SCREEN_DAYS} days up to ${oldEnd}` : `Last ${SCREEN_DAYS} days`;
}

function inWindow(days: number, oldEnd: string | null): string {
  return oldEnd ? `in the ${days} days up to ${oldEnd}` : `in the last ${days} days`;
}

export function noVisitsText(oldEnd: string | null): string {
  return `No AI bot visited this site ${inWindow(SCREEN_DAYS, oldEnd)}.`;
}

// --- Numbers ---

/** "About" stands before the number of a sentence when one of its days is an estimate. */
function about(text: string, estimated: boolean): string {
  return estimated ? `About ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

export const ESTIMATES = 'These numbers are estimates.';

export function groupsCaption(estimated: boolean): string {
  return estimated
    ? `How often each bot read a page. ${ESTIMATES}`
    : 'How often each bot read a page';
}

/** The table needs a line only for an estimate: its header names the numbers. */
export function pagesCaption(estimated: boolean): string | null {
  return estimated ? `How many visits each page got. ${ESTIMATES}` : null;
}

const SIDE: Record<AiBotRefusedBy, string> = { cloudflare: 'firewall', server: 'server' };

/** `oldEnd` is the last day of old numbers, see `oldEndOf`. */
export function warningText(
  w: AiBotWarning,
  oldEnd: string | null = null,
): { title: string; body: string } {
  const visits = plural(w.visits, 'visit', 'visits');
  return {
    title: `Your ${SIDE[w.by]} refuses ${w.bot}`,
    body: about(
      `${visits} ${inWindow(WARNING_DAYS, oldEnd)} were ${statusText(w.status)}.`,
      w.estimated,
    ),
  };
}

export interface LineParts {
  label: string;
  /** Null when the words say everything. */
  count: number | null;
  note: string | null;
}

/** A bot can still read pages, for example before the block or because it ignores robots.txt. */
function blockedParts(label: string, read: number, block: string): LineParts {
  return read > 0
    ? { label, count: read, note: `(${block})` }
    : { label, count: null, note: block };
}

/** One bot of a group. Nothing warns about a training bot, so its text names who refuses it. */
export function lineParts(l: AiBotLine): LineParts {
  const bot = botById(l.bot);
  const label = bot?.label ?? l.bot;
  // The labels of 2 Claude bots are the same, and the mark is for one of them: use the id.
  if (l.block === 'intentional') return blockedParts(l.bot, l.read, 'blocked on purpose');
  if (l.block === 'robots') return blockedParts(label, l.read, 'blocked by your robots.txt');
  // Reads say that the bot gets pages, so its errors are only in the list of pages.
  if (l.read === 0 && l.refused === 0 && l.errors > 0) {
    return { label, count: null, note: `got only errors (${formatCount(l.errors)})` };
  }
  if (l.refused === 0) return { label, count: l.read, note: null };
  const by = bot?.group === 'training' && l.refusedBy ? ` by your ${SIDE[l.refusedBy]}` : '';
  // The number shows why a bot with a few refusals has no warning.
  const times = `${formatCount(l.refused)} ${l.refused === 1 ? 'time' : 'times'}`;
  return l.read === 0
    ? { label, count: null, note: `refused ${times}${by}` }
    : { label, count: l.read, note: `(${formatCount(l.refused)} refused${by})` };
}

export function lineText(l: AiBotLine): string {
  const { label, count, note } = lineParts(l);
  return [label, count === null ? null : formatCount(count), note].filter(Boolean).join(' ');
}

export function problemText(p: AiBotProblem): string {
  if (p.kind === 'status') return statusText(p.status);
  if (p.kind === 'issues') return plural(p.count, 'open issue', 'open issues');
  return 'Not scanned';
}

export function unconfirmedText(count: number, estimated: boolean): string {
  const end = count === 1 ? 'It is not counted.' : 'They are not counted.';
  const visits = plural(count, 'visit', 'visits');
  return about(`${visits} used a bot name but could not be confirmed. ${end}`, estimated);
}

/** Google and Bing have no part in the list of pages. */
function hasAiReads({ groups }: AiBotView): boolean {
  return groups.some((g) => g.group !== 'engines' && g.bots.some((b) => b.read > 0));
}

/** An empty list is good news only when an AI bot read pages and all days are loaded. */
export function showsPages(view: AiBotView): boolean {
  return view.pages.length > 0 || (!view.historyLoading && hasAiReads(view));
}
