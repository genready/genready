/**
 * Words and numbers of the client report. Pure, so each rule has its own test.
 * The wording of a plan status and of the Prove signal is the one of the web
 * app (client/src/lib/ai-visibility.ts), so the PDF and the screen never say
 * two things about the same plan.
 */
import type { BriefStatus, ProveView } from '@shared/aiGapTypes';
import type { GapKind } from '@shared/aiGaps';
import type { ClientReportData } from '@shared/ee/clientReport';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import { COPY, formatPct } from '@/lib/ai-visibility';

type Signal1 = ProveView['signal1']['state'];

const SIGNAL1_TEXT: Record<Signal1, string> = {
  waiting: COPY.proveWaiting,
  unreadable: COPY.unreadable,
  live: COPY.proveLive,
  named: COPY.proveNamed,
  not_named: COPY.proveNotNamed,
  removed: COPY.replyRemoved,
};

/** A reply (Listen) is a post of the user, so it has its own words. */
const REPLY_TEXT: Partial<Record<Signal1, string>> = {
  live: COPY.replyLive,
  unreadable: COPY.replyUnreadable,
  removed: COPY.replyRemoved,
};

export const STATUS_TEXT: Record<BriefStatus, string> = COPY.briefStatus;

const roundPoints = (current: number, previous: number): number =>
  Math.round(current) - Math.round(previous);

/** "+10 points", "-3 points", "No change", or "-" when one period has no answer. */
export function changeText(current: number | null, previous: number | null): string {
  if (current === null || previous === null) return '-';
  const points = roundPoints(current, previous);
  if (points === 0) return 'No change';
  const unit = Math.abs(points) === 1 ? 'point' : 'points';
  return `${points > 0 ? '+' : '-'}${Math.abs(points)} ${unit}`;
}

/** The line under the total on the cover. */
export function trendText(current: number | null, previous: number | null): string {
  if (current === null) return 'No answers yet';
  if (previous === null) return 'No earlier period to compare';
  const points = roundPoints(current, previous);
  const from = `from ${formatPct(previous)}`;
  if (points === 0) return `No change ${from}`;
  const unit = Math.abs(points) === 1 ? 'point' : 'points';
  return `${points > 0 ? 'Up' : 'Down'} ${Math.abs(points)} ${unit} ${from}`;
}

/** The label of the fixes figure on the cover. It names its window. */
export const COVER_FIXES_LABEL = `Fixes in the last ${CLIENT_REPORT_DAYS} days`;

/** The line under the average score on the cover. The score is a number from 0 to 100, not a percent. */
export function scoreTrendText(score: ClientReportData['totals']['score']): string {
  const { current, change, comparedSites, scoredSites } = score;
  if (current === null) return 'No scan yet';
  if (change === null) return 'No earlier scan to compare';
  const unit = Math.abs(change) === 1 ? 'point' : 'points';
  const text =
    change === 0
      ? `No change in ${CLIENT_REPORT_DAYS} days`
      : `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} ${unit} in ${CLIENT_REPORT_DAYS} days`;
  return comparedSites < scoredSites
    ? `${text}, for ${comparedSites} of ${scoredSites} sites`
    : text;
}

/** The first Prove signal of a plan. Null for a plan that is not done. */
export function proveText(kind: GapKind, prove: ProveView | null): string | null {
  if (!prove) return null;
  const state = prove.signal1.state;
  const reply = kind === 'listen_thread' ? REPLY_TEXT[state] : undefined;
  return reply ?? SIGNAL1_TEXT[state];
}

/** "AI named you in 10% of answers before and 25% after." Null when a period has no answer. */
export function proveShareText(prove: ProveView | null): string | null {
  if (!prove) return null;
  const { before, after } = prove.signal2;
  if (before.mentionedPct === null || after.mentionedPct === null) return null;
  return `AI named you in ${formatPct(before.mentionedPct)} of answers before and ${formatPct(after.mentionedPct)} after.`;
}

/** A day (YYYY-MM-DD) or a timestamp (the regression time is one): its UTC day. */
const dayOf = (value: string): string => value.slice(0, 10);

/** "December 1, 2026" from a YYYY-MM-DD day. The server plans in UTC days. */
export function longDay(isoDay: string): string {
  return new Date(`${dayOf(isoDay)}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** "Dec 10, 2026". Takes a day or a timestamp. */
export function shortDay(isoDay: string): string {
  return new Date(`${dayOf(isoDay)}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
