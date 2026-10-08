import { ApiError } from './queryClient';

/**
 * The message for a site analysis that did not start, from the Re-run button
 * or an issue's Re-scan button. Both buttons used to drop the server's answer,
 * so a click inside the weekly limit did nothing at all.
 */
export function describeSiteRunError(error: unknown, now: Date = new Date()): string {
  const body = error instanceof ApiError ? error.body : {};
  const code = typeof body.error === 'string' ? body.error : undefined;

  if (code === 'weekly_cap_reached') {
    const next = typeof body.nextAvailable === 'string' ? new Date(body.nextAvailable) : null;
    const when =
      next && !Number.isNaN(next.getTime()) && next > now
        ? ` You can run the next one on ${next.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.`
        : '';
    return `Your plan includes one analysis per site each week.${when}`;
  }
  if (code === 'plan_does_not_include_site_analysis') {
    return 'Full-site analysis is part of the Pro and Agency plans.';
  }
  return 'The analysis did not start. Try again in a moment.';
}
