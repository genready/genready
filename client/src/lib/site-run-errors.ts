import { ownText } from '@shared/planSentences';
import { RESCANS_PER_SITE_PER_DAY } from '@shared/plans';
import { ApiError } from './queryClient';

/**
 * The message for a site scan that did not start, from the Re-run button
 * or an issue's Re-scan button. Both buttons used to drop the server's answer,
 * so a click inside the weekly limit did nothing at all.
 */
export function describeSiteRunError(error: unknown, now: Date = new Date()): string {
  return describeRunRefusal(error instanceof ApiError ? error.body : {}, now);
}

/** A day the way the site page writes it, such as "October 13". */
export function dayName(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
}

/** The same message from the server's answer, for a page that knows it before a click. */
export function describeRunRefusal(
  body: { error?: unknown; nextAvailable?: unknown },
  now: Date = new Date(),
): string {
  const code = typeof body.error === 'string' ? body.error : undefined;

  if (code === 'weekly_cap_reached') {
    const next = typeof body.nextAvailable === 'string' ? new Date(body.nextAvailable) : null;
    const when =
      next && !Number.isNaN(next.getTime()) && next > now
        ? ` You can run the next one on ${dayName(next)}.`
        : '';
    return `Your plan includes one site scan per site each week.${when}`;
  }
  if (code === 'rescan_daily_cap_reached') {
    return `You can re-scan a site ${RESCANS_PER_SITE_PER_DAY} times a day. Try again tomorrow, or run ${ownText('the weekly', 'a new')} site scan.`;
  }
  if (code === 'run_in_progress') {
    return 'A scan of this site is running. Re-scan when it finishes.';
  }
  if (code === 'plan_does_not_include_site_analysis') {
    return 'Site scans are part of the paid plans.';
  }
  return 'The scan did not start. Try again in a moment.';
}
