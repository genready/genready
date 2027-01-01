import { DEFAULT_PERIOD, daysOf, type Days } from '@shared/analyticsPeriod';

/**
 * The period of the analytics as the server and the address of the page have it:
 * `range=7d`. For the numbers of a tab, the source can follow (analytics-source.ts).
 */
export type Period = string;

export const DEFAULT: Period = `range=${DEFAULT_PERIOD}`;

const choiceOf = (query: string) => Object.fromEntries(new URLSearchParams(query));

export const rangeOf = (period: Period): string => choiceOf(period).range;

/** The period in the address of the page. A wrong one is the default. */
export function periodFrom(search: string): Period {
  const { range, from, to } = choiceOf(search);
  if (!range || !daysOf({ range, from, to })) return DEFAULT;
  return range === 'custom' ? ownDates(from, to) : `range=${range}`;
}

export const ownDates = (from: string, to: string): Period => `range=custom&from=${from}&to=${to}`;

export const periodDays = (period: Period): Days | null => daysOf(choiceOf(period));

/** The address of the server or of a tab, with the period. */
export const withPeriod = (address: string, period: Period): string =>
  `${address}${address.includes('?') ? '&' : '?'}${period}`;

/** `2027-01-09` is "9 Jan 2027". */
export const dayText = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

export function periodText(period: Period): string {
  const days = periodDays(period);
  if (!days) return '';
  if (days.from === null) return `Until ${dayText(days.to)} (UTC)`;
  if (days.from === days.to) return `${dayText(days.to)} (UTC)`;
  return `${dayText(days.from)} to ${dayText(days.to)} (UTC)`;
}
