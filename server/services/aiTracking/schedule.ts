/** Schedule math of AI visibility tracking. Pure, UTC only. */
import { createHash } from 'node:crypto';
import type { Schedule } from '../../../shared/aiTracking';

const DAY_MS = 86_400_000;
/** No slot in the last hour of the day: a late tick or a short restart must not lose the run day. */
const SLOT_MINUTES = 1380;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days of the week (0 = Sunday) that each schedule runs on. */
const SCHEDULE_DAYS: Readonly<Record<Schedule, readonly number[]>> = {
  mwf: [1, 3, 5],
  tts: [2, 4, 6],
};

/** Milliseconds at UTC midnight of a YYYY-MM-DD day. Throws on a malformed or impossible day. */
export function dayToMs(day: string): number {
  const m = DAY_RE.exec(day);
  if (!m) throw new RangeError(`Invalid day: ${String(day)}`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(ms).toISOString().slice(0, 10) !== day) throw new RangeError(`Invalid day: ${day}`);
  return ms;
}

export function addDays(day: string, n: number): string {
  return new Date(dayToMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

export function todayUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function minuteOfDayUtc(now: Date): number {
  return now.getUTCHours() * 60 + now.getUTCMinutes();
}

/**
 * Stable per domain: the first sha256 byte picks the schedule, the next 2 bytes pick the minute
 * (0 to 1379, so 22:59 UTC at the latest).
 */
export function schedulePatternFor(domainId: string): { schedule: Schedule; slotMinute: number } {
  const digest = createHash('sha256').update(domainId).digest();
  return {
    schedule: digest[0] % 2 === 0 ? 'mwf' : 'tts',
    slotMinute: ((digest[1] << 8) | digest[2]) % SLOT_MINUTES,
  };
}

export function isScheduledDay(schedule: Schedule, day: string): boolean {
  return SCHEDULE_DAYS[schedule].includes(new Date(dayToMs(day)).getUTCDay());
}

/** The first scheduled day on or after `fromInclusive`. */
export function nextScheduledDay(schedule: Schedule, fromInclusive: string): string {
  for (let i = 0; i < 7; i++) {
    const day = addDays(fromInclusive, i);
    if (isScheduledDay(schedule, day)) return day;
  }
  throw new Error('[ai-tracking] no scheduled day in 7 days');
}

/** UTC midnight of the latest `billingDay` on or before `now`. */
export function billingMonthStart(now: Date, billingDay: number): Date {
  const day = Math.min(28, Math.max(1, Math.floor(billingDay)));
  const month = now.getUTCDate() >= day ? now.getUTCMonth() : now.getUTCMonth() - 1;
  return new Date(Date.UTC(now.getUTCFullYear(), month, day));
}
