/** The data of the weekly AI visibility chart: rows, events and the text summary. No React here. */
import type { AiVisibilityOverview, WeekView } from '@shared/aiVisibilityTypes';
import { formatPct } from './ai-visibility';
import { formatDay, plural } from './search-console';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export const timeOf = (isoDay: string): number => Date.parse(`${isoDay}T00:00:00Z`);
export const isoDayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

export interface ChartEvent {
  kind: 'fix' | 'prompts';
  day: string;
  text: string;
}

export interface ChartRow {
  time: number;
  /** Null: a week without data. It makes a gap in the lines. */
  week: WeekView | null;
  named: number | null;
  cited: number | null;
  /** Lowest and highest day. */
  band: [number, number] | null;
  events: ChartEvent[];
}

/** One event for each day with a verified fix, and one for each day the prompts changed. Ascending. */
export function chartEvents(
  data: Pick<AiVisibilityOverview, 'markers' | 'promptChanges'>,
): ChartEvent[] {
  const fixes = data.markers.map(({ date, fixes: list }): ChartEvent => ({
    kind: 'fix',
    day: date,
    text: `${formatDay(date)}: ${plural(list.length, 'fix', 'fixes')} verified`,
  }));
  const changes = data.promptChanges.map((day): ChartEvent => ({
    kind: 'prompts',
    day,
    text: `${formatDay(day)}: prompts changed`,
  }));
  return [...fixes, ...changes].sort((a, b) => a.day.localeCompare(b.day));
}

/** One row for every week from the first to the last, also for a week without data. */
export function chartRows(series: readonly WeekView[], events: readonly ChartEvent[]): ChartRow[] {
  if (series.length === 0) return [];
  const byTime = new Map(series.map((w) => [timeOf(w.weekStart), w]));
  const first = timeOf(series[0].weekStart);
  const count = Math.round((timeOf(series[series.length - 1].weekStart) - first) / WEEK_MS) + 1;
  return Array.from({ length: count }, (_, i) => {
    const time = first + i * WEEK_MS;
    const week = byTime.get(time) ?? null;
    const low = week?.lowPct ?? null;
    const high = week?.highPct ?? null;
    return {
      time,
      week,
      named: week?.mentionedPct ?? null,
      cited: week?.citedPct ?? null,
      band: low !== null && high !== null ? [low, high] : null,
      events: events.filter((e) => timeOf(e.day) >= time && timeOf(e.day) < time + WEEK_MS),
    };
  });
}

/** From the first week to the last week or event. An event can be later than the last Monday. */
export function timeDomain(
  rows: readonly ChartRow[],
  events: readonly ChartEvent[],
): [number, number] {
  const times = [...rows.map((r) => r.time), ...events.map((e) => timeOf(e.day))];
  const min = Math.min(...times);
  const max = Math.max(...times);
  // One week alone stands in the middle.
  return min === max ? [min - WEEK_MS, max + WEEK_MS] : [min, max];
}

/** The top of the percent axis: 20, 40, 60, 80 or 100, so its 4 steps are whole numbers. */
export function percentTop(rows: readonly ChartRow[]): number {
  const highest = Math.max(...rows.flatMap((r) => [r.named ?? 0, r.cited ?? 0, r.band?.[1] ?? 0]));
  return Math.min(100, Math.max(20, Math.ceil(highest / 20) * 20));
}

export function chartSummary(series: readonly WeekView[], events: readonly ChartEvent[]): string {
  const last = series[series.length - 1];
  const count = (kind: ChartEvent['kind']) => events.filter((e) => e.kind === kind).length;
  const fixes = count('fix');
  const changes = count('prompts');
  return [
    `Share of AI answers that name or cite the site, for ${plural(series.length, 'week', 'weeks')}.`,
    last &&
      `Week of ${formatDay(last.weekStart)}: named in ${formatPct(last.mentionedPct)}, cited in ${formatPct(last.citedPct)}.`,
    fixes > 0 && `Fixes verified on ${plural(fixes, 'day', 'days')}.`,
    changes > 0 && `Prompts changed on ${plural(changes, 'day', 'days')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}
