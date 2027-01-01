import { sql, type SQL } from 'drizzle-orm';
import { daysBefore, daysOf, type Days } from '@shared/analyticsPeriod';

/** The days of a period as times: from `since` on, before `until`. */
export interface Period extends Days {
  since: Date;
  until: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const midnight = (day: string) => Date.parse(`${day}T00:00:00Z`);

const asPeriod = ({ from, to }: Days): Period => ({
  from,
  to,
  since: new Date(from === null ? 0 : midnight(from)),
  until: new Date(midnight(to) + DAY_MS),
});

/** The period that the admin page asks for (shared/analyticsPeriod.ts). Null when it is not valid. */
export function periodOf(query: { range?: unknown; from?: unknown; to?: unknown }): Period | null {
  const days = daysOf(query);
  return days && asPeriod(days);
}

export function periodBefore(period: Period): Period | null {
  const days = daysBefore(period);
  return days && asPeriod(days);
}

export const inPeriod = (column: SQL, { since, until }: Pick<Period, 'since' | 'until'>): SQL =>
  sql`(${column} >= ${since.toISOString()}::timestamptz and ${column} < ${until.toISOString()}::timestamptz)`;
