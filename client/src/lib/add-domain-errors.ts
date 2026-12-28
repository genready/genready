import {
  effectiveSiteLimit,
  getDomainLimits,
  nextPlanUp,
  planDisplayName,
  trialCapText,
} from '@shared/plans';
import { selfHost } from '@/lib/self-host';

/** What the client knows about the account's trial. `trialEndsAt` is an ISO string from the server. */
export interface TrialInfo {
  trialEndsAt?: string | Date | null;
}

function parseTrialEnd(info: TrialInfo | undefined): Date | null {
  if (!info?.trialEndsAt) return null;
  const date = new Date(info.trialEndsAt);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface AddDomainErrorView {
  text: string;
  /** Offer the pricing page alongside the message. */
  upgrade: boolean;
}

/**
 * Turn the add-site error codes into something a person can act on. The
 * server answers with codes like `domain_limit_reached`, and the dialog used
 * to print them as they were. A start-analysis error comes after the site is
 * added and the dialog has closed: describeSiteRunError words that one.
 */
export function describeAddDomainError(
  message: string,
  plan: string | null | undefined,
  trial?: TrialInfo,
): AddDomainErrorView {
  switch (message) {
    case 'domain_limit_reached': {
      const limit = getDomainLimits(plan).monitoredDomains;
      const trialEnd = parseTrialEnd(trial);
      // An Agency trial holds fewer sites than the plan: more open when it ends.
      const cap = effectiveSiteLimit(plan, trialEnd, new Date());
      if (limit && cap !== null && cap < limit && plan) {
        return { text: trialCapText(plan, trialEnd), upgrade: false };
      }
      if (!limit) {
        return { text: 'Full-site analysis is part of the paid plans.', upgrade: true };
      }
      if (plan === 'free') {
        return {
          text: `Your Free plan includes ${limit} site. Delete it to add another, or upgrade for more.`,
          upgrade: true,
        };
      }
      const next = nextPlanUp(plan);
      // The top plan: there is nothing to upgrade to.
      if (!next) {
        return {
          text: `Your ${planDisplayName(plan)} plan is full. Delete a site to add this one, or email kris@genready.ai to talk about more.`,
          upgrade: false,
        };
      }
      return {
        text: `Your ${planDisplayName(plan)} plan is full. Delete a site to add this one, or upgrade to ${planDisplayName(next)}.`,
        upgrade: true,
      };
    }
    case 'domain_already_added':
      return {
        text: 'This site is already in your sites. Open it from the Sites list.',
        upgrade: false,
      };
    case 'verified_elsewhere':
      return {
        text: selfHost()
          ? 'Another account on this server already has this site.'
          : 'Another GenReady account has already verified this site. If it is yours, contact kris@genready.ai.',
        upgrade: false,
      };
    case 'invalid input':
      return { text: 'Enter an address such as example.com.', upgrade: false };
    default:
      return /^[a-z]+(_[a-z]+)+$/.test(message)
        ? { text: 'Something went wrong adding this site. Try again in a moment.', upgrade: false }
        : { text: message, upgrade: false };
  }
}

/**
 * May this account try to add another site? `activeSites` counts only the
 * sites that are not paused, as the server does. During an Agency trial the
 * cap is 10 sites. An unknown plan (usage still loading) counts as allowed:
 * the server enforces the limit, and a wrong Free default would block paid users.
 */
export function canAddSite(
  plan: string | null | undefined,
  activeSites: number,
  trial?: TrialInfo,
): boolean {
  if (!plan) return true;
  const limit = effectiveSiteLimit(plan, parseTrialEnd(trial), new Date());
  return limit === null || activeSites < limit;
}

/** Sites that count toward the plan: a paused site holds no place. */
export function activeSiteCount(
  sites: readonly { pausedAt?: string | Date | null }[] | undefined,
): number {
  return (sites ?? []).filter((site) => !site.pausedAt).length;
}
