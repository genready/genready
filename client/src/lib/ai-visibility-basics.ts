/**
 * The labels and numbers that the example cards of the public pages share with the app.
 * Small on purpose: the home page loads it. All other texts are in ai-visibility.ts.
 */
import { GAP_WINDOW_DAYS } from '@shared/aiGaps';
import type { AiEngine } from '@shared/aiTracking';
import type { WeekView } from '@shared/aiVisibilityTypes';
import { plural } from '@shared/numberText';
import { formatDay } from './day-text';

/** The texts of one place in "Where to add your site". */
export const CARD_COPY = {
  gapsTitle: 'Where to add your site',
  kindLabel: {
    platform: 'Post here',
    article: 'Ask to be listed',
    own_site: 'Write your own page',
    listen_thread: 'Post here',
    listen_topic: 'Write your own page',
  },
  examplesOn: (noun: string, platform: string) => `AI cites these ${noun} on ${platform}`,
  placeLink: {
    article: 'The list that AI cites',
    own_site: 'The page of the other brand',
    listen_thread: 'The thread',
    listen_topic: 'Posts behind this idea',
  },
  newThisWeek: 'New this week',
  aiCitesThread: 'AI cites this thread',
  citedIn: (answers: number, prompts: number) =>
    `AI cited it in ${plural(answers, 'answer', 'answers')}, for ${prompts} of your prompts, in the last ${GAP_WINDOW_DAYS / 7} weeks`,
  morePrompts: (n: number) => `+${plural(n, 'more prompt', 'more prompts')}`,
  fewerPrompts: 'Show fewer prompts',
  writingBrief: 'Writing...',
  briefStatus: { open: 'Plan ready', done: 'Done', dismissed: 'Dismissed', closed: 'Closed' },
} as const;

export const ENGINE_LABELS: Record<AiEngine, string> = {
  chatgpt: 'ChatGPT',
  aioverview: 'Google AI Overview',
  aimode: 'Google AI Mode',
  gemini: 'Gemini',
};

export function formatPct(n: number | null): string {
  return n === null ? '-' : `${Math.round(n)}%`;
}

/** "28-40%", or null with fewer than 2 run days. */
export function formatRange(week: Pick<WeekView, 'lowPct' | 'highPct'>): string | null {
  if (week.lowPct === null || week.highPct === null) return null;
  return `${Math.round(week.lowPct)}-${Math.round(week.highPct)}%`;
}

export function headline(week: WeekView): string {
  const range = formatRange(week);
  return `Named in ${formatPct(week.mentionedPct)} of AI answers${range ? ` (${range})` : ''}`;
}

const DAY_MS = 86_400_000;

/** The Monday (UTC) of the week of `date`, as YYYY-MM-DD. */
export function mondayOf(date: Date): string {
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - daysSinceMonday * DAY_MS).toISOString().slice(0, 10);
}

/** The newest week with data can be older than this week, and then the line names it. */
export function sampleLine(week: WeekView, now: Date = new Date()): string {
  const when =
    week.weekStart === mondayOf(now) ? 'this week' : `in the week of ${formatDay(week.weekStart)}`;
  return `from ${plural(week.answers, 'answer', 'answers')} ${when}`;
}

export function brandedLine(branded: NonNullable<WeekView['branded']>): string {
  const answers = plural(branded.answers, 'answer', 'answers');
  return `Prompts with your brand name are counted separately: named in ${formatPct(branded.mentionedPct)} of ${answers}.`;
}

/** The URL when it is http or https, else null. Sources come from the AI engines. */
export function safeHttpUrl(url: string): string | null {
  try {
    const { protocol, href } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? href : null;
  } catch {
    return null;
  }
}

/** "youtube.com/watch": the host and the path of a URL, as link text. Other text stays as it is. */
export function urlLabel(url: string): string {
  try {
    const { host, pathname } = new URL(url);
    return `${host.replace(/^www\./, '')}${pathname.replace(/\/+$/, '')}`;
  } catch {
    return url;
  }
}
