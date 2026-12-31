import { planDisplayName, getPlanLimits, nextPlanUp } from '@shared/plans';
import { ApiError } from './queryClient';

/**
 * Turn the create-schedule error codes into a message a person can act on.
 * The server answers with codes like `scheduled_scan_limit_reached`, and the
 * toast used to print them as they were.
 */
export function describeScheduleError(err: unknown): string {
  const body = err instanceof ApiError ? (err.body as Record<string, unknown>) : {};
  const message = err instanceof Error ? err.message : '';
  const code = typeof body.error === 'string' ? body.error : message;

  switch (code) {
    case 'scheduled_scan_limit_reached': {
      const plan = typeof body.plan === 'string' ? body.plan : null;
      const limit =
        typeof body.limit === 'number' ? body.limit : getPlanLimits(plan).scheduledScans;
      const next = nextPlanUp(plan);
      // The top plan: there is nothing to upgrade to.
      if (!next) {
        return `Your ${planDisplayName(plan)} plan includes ${limit} scheduled scans. Delete one to add another, or email support@genready.ai to talk about more.`;
      }
      return `Your ${planDisplayName(plan)} plan includes ${limit} scheduled scans. Delete one to add another, or upgrade to ${planDisplayName(next)} for ${getPlanLimits(next).scheduledScans}.`;
    }
    case 'scheduled_scans_not_available':
      return 'Scheduled scans are part of the paid plans.';
    case 'invalid_input':
      return 'Enter a full page address, such as https://example.com/pricing.';
    default:
      if (typeof body.message === 'string' && body.message) return body.message;
      return /^[a-z]+(_[a-z]+)+$/.test(code)
        ? 'Could not create the scheduled scan. Try again in a moment.'
        : message || 'Could not create the scheduled scan. Try again in a moment.';
  }
}
