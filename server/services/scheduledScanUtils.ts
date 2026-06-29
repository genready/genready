export type Cadence = 'daily' | 'weekly' | 'monthly';

/**
 * Compute the next fire time for a scheduled scan given its cadence.
 * Uses UTC arithmetic throughout to avoid timezone ambiguity.
 */
export function computeNextRunAt(cadence: Cadence, from: Date): Date {
  const next = new Date(from.getTime());

  if (cadence === 'daily') {
    next.setUTCDate(next.getUTCDate() + 1);
  } else if (cadence === 'weekly') {
    next.setUTCDate(next.getUTCDate() + 7);
  } else if (cadence === 'monthly') {
    const originalDay = next.getUTCDate();
    next.setUTCMonth(next.getUTCMonth() + 1);

    // If the date changed (overflow), clamp to the last valid day of the month
    if (next.getUTCDate() !== originalDay) {
      next.setUTCDate(0); // 0 means last day of previous month
    }
  } else {
    throw new Error(`Unknown cadence: ${cadence}`);
  }

  return next;
}

/**
 * Compute the initial nextRunAt for a brand-new scheduled scan.
 * Returns the next occurrence of the cadence boundary after now.
 * - daily  → next UTC midnight
 * - weekly → same time 7 days from now
 * - monthly → same time 1 calendar month from now
 */
export function computeInitialNextRunAt(cadence: Cadence, now: Date = new Date()): Date {
  if (cadence === 'daily') {
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
    );
  }
  return computeNextRunAt(cadence, now);
}
