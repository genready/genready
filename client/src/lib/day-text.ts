/** `2026-11-05` as `5 Nov 2026`, read as a UTC day. */
export function formatDay(isoDay: string, withYear = true): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}
