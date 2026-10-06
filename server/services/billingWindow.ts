/**
 * Billing window helpers — pure date math, no DB dependencies.
 *
 * Used by usageService to decide which month a given user's usage counts
 * against. Registered users get anniversary-based windows keyed off their
 * `createdAt` date; anonymous users fall back to calendar months.
 */

export function getCalendarMonthBounds(now: Date = new Date()): { start: Date; end: Date } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

/**
 * Compute the current monthly billing window based on the user's registration
 * anniversary. A user who registered on the 15th gets a window that runs from
 * the 15th of the current (or previous) month to the 14th of the next.
 *
 * Day-of-month is clamped to the last valid day of shorter months, e.g. a user
 * who registered on Jan 31 gets a Feb window ending on Feb 28 (or 29).
 */
export function getAnniversaryMonthBounds(
  registrationDate: Date,
  now: Date = new Date(),
): { start: Date; end: Date } {
  const regDay = registrationDate.getUTCDate();

  const makeWindowStart = (year: number, month: number): Date => {
    // month is 0-indexed; day 0 of next month = last day of this month
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const day = Math.min(regDay, daysInMonth);
    return new Date(Date.UTC(year, month, day));
  };

  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth();
  const thisMonthWindowStart = makeWindowStart(currentYear, currentMonth);

  if (now.getTime() >= thisMonthWindowStart.getTime()) {
    // Past this month's anniversary day → current window is this month
    return {
      start: thisMonthWindowStart,
      end: makeWindowStart(currentYear, currentMonth + 1),
    };
  }
  // Before this month's anniversary day → current window started last month
  return {
    start: makeWindowStart(currentYear, currentMonth - 1),
    end: thisMonthWindowStart,
  };
}

/** The day after a YYYY-MM-DD period end: when a monthly allowance resets. */
export function nextDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
