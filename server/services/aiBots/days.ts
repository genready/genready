import { addDays, todayUtc } from '../aiTracking/schedule';

const HOUR_MS = 3_600_000;

/**
 * Cloudflare can add data to a day after it ends. Two hours later the day is settled: the
 * nightly run starts at this hour (UTC), and no load takes a day before it.
 */
export const SETTLE_HOURS = 2;

/** The newest full UTC day that is safe to load. A loaded day never loads again. */
export function lastSettledDay(now: Date): string {
  return addDays(todayUtc(new Date(now.getTime() - SETTLE_HOURS * HOUR_MS)), -1);
}
