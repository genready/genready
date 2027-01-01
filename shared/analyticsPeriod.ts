/**
 * The period of the numbers on the admin page. The page sends the choice, and
 * the server makes the days of it. All days are UTC, and both ends are included.
 */
export const PERIODS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: '90d', label: 'Last 90 days' },
  { id: 'month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: '12m', label: 'Last 12 months' },
  { id: 'all', label: 'All time' },
  { id: 'custom', label: 'Your own dates' },
] as const;
export type PeriodId = (typeof PERIODS)[number]['id'];
export const DEFAULT_PERIOD: PeriodId = '30d';

export interface Days {
  /** 'YYYY-MM-DD'. Null: from the first row on. */
  from: string | null;
  to: string;
}
export type Bucket = 'day' | 'week' | 'month';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A chart with more columns is hard to read. */
const MAX_DAY_COLUMNS = 62;
const MAX_WEEK_COLUMNS = 54;

const text = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);

function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const ms = time(value);
  return !Number.isNaN(ms) && text(ms) === value;
}

/** The days of a choice, or null when it is not valid. */
export function daysOf(
  query: { range?: unknown; from?: unknown; to?: unknown },
  now: number = Date.now(),
): Days | null {
  const today = text(now);
  const last = (days: number): Days => ({
    from: text(time(today) - (days - 1) * DAY_MS),
    to: today,
  });
  const date = new Date(now);
  const monthStart = (back: number) =>
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1);
  switch (query.range ?? DEFAULT_PERIOD) {
    case 'today':
      return last(1);
    case 'yesterday':
      return { from: text(time(today) - DAY_MS), to: text(time(today) - DAY_MS) };
    case '7d':
      return last(7);
    case '30d':
      return last(30);
    case '90d':
      return last(90);
    case 'month':
      return { from: text(monthStart(0)), to: today };
    case 'last_month':
      return { from: text(monthStart(1)), to: text(monthStart(0) - DAY_MS) };
    case '12m':
      return last(365);
    case 'all':
      return { from: null, to: today };
    case 'custom': {
      const { from, to } = query;
      if (!isDay(from) || !isDay(to) || from > to || from > today) return null;
      return { from, to: to > today ? today : to };
    }
    default:
      return null;
  }
}

/** As many days, directly before. Null for all time. */
export function daysBefore({ from, to }: Days): Days | null {
  if (from === null) return null;
  const length = time(to) - time(from) + DAY_MS;
  return { from: text(time(from) - length), to: text(time(from) - DAY_MS) };
}

export function bucketFor(from: string, to: string): Bucket {
  const days = (time(to) - time(from)) / DAY_MS + 1;
  if (days <= MAX_DAY_COLUMNS) return 'day';
  return days <= (MAX_WEEK_COLUMNS - 1) * 7 ? 'week' : 'month';
}

/** The first day of the day, week (from Monday) or month. */
function bucketStart(day: string, bucket: Bucket): string {
  if (bucket === 'day') return day;
  if (bucket === 'month') return `${day.slice(0, 7)}-01`;
  return text(time(day) - ((new Date(time(day)).getUTCDay() + 6) % 7) * DAY_MS);
}

/** One row for each day, week or month from `from` to `to`, also when nothing happened. */
export function groupDays<Key extends string>(
  rows: ({ date: string } & Record<Key, number>)[],
  keys: readonly Key[],
  from: string,
  to: string,
  bucket: Bucket,
): ({ date: string } & Record<Key, number>)[] {
  const sums = new Map<string, Record<Key, number>>();
  const zero = () => Object.fromEntries(keys.map((key) => [key, 0])) as Record<Key, number>;
  for (let ms = time(from); ms <= time(to); ms += DAY_MS) {
    const start = bucketStart(text(ms), bucket);
    if (!sums.has(start)) sums.set(start, zero());
  }
  for (const row of rows) {
    const start = bucketStart(row.date, bucket);
    const sum = sums.get(start);
    if (!sum) continue;
    sums.set(
      start,
      Object.fromEntries(keys.map((key) => [key, sum[key] + row[key]])) as Record<Key, number>,
    );
  }
  return [...sums].map(([date, sum]) => ({ date, ...sum }));
}
