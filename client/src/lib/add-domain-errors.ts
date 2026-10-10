import { getPlanLabel, getDomainLimits } from '@shared/plans';

export interface AddDomainErrorView {
  text: string;
  /** Offer the pricing page alongside the message. */
  upgrade: boolean;
}

/**
 * Turn the add-site and start-analysis error codes into something a person
 * can act on. The server answers with codes like `domain_limit_reached`, and
 * the dialog used to print them as they were.
 */
export function describeAddDomainError(
  message: string,
  plan: string | null | undefined,
): AddDomainErrorView {
  switch (message) {
    case 'domain_limit_reached': {
      const limit = getDomainLimits(plan).monitoredDomains;
      if (!limit) {
        return { text: 'Full-site analysis is part of the Pro and Agency plans.', upgrade: true };
      }
      if (plan === 'free') {
        return {
          text: `Your Free plan includes ${limit} site. Delete it to add another, or upgrade for more.`,
          upgrade: true,
        };
      }
      // Agency is the top plan: there is nothing to upgrade to.
      if (plan === 'agency') {
        return {
          text: `Your Agency plan includes ${limit} sites. Delete a site to add this one, or email kris@genready.ai to talk about more.`,
          upgrade: false,
        };
      }
      return {
        text: `Your ${getPlanLabel(plan)} plan includes ${limit} sites. Delete a site to add this one, or upgrade for more.`,
        upgrade: true,
      };
    }
    case 'plan_does_not_include_site_analysis':
      return { text: 'Full-site analysis is part of the Pro and Agency plans.', upgrade: true };
    case 'weekly_cap_reached':
      return {
        text: 'The site was added. Your plan includes one analysis per site each week, so start it from the site page when the week is up.',
        upgrade: false,
      };
    case 'domain_already_added':
      return {
        text: 'This site is already in your sites. Open it from the Sites list.',
        upgrade: false,
      };
    case 'verified_elsewhere':
      return {
        text: 'Another GenReady account has already verified this site. If it is yours, contact kris@genready.ai.',
        upgrade: false,
      };
    case 'invalid input':
      return { text: 'Enter a domain such as example.com.', upgrade: false };
    default:
      return /^[a-z]+(_[a-z]+)+$/.test(message)
        ? { text: 'Something went wrong adding this site. Try again in a moment.', upgrade: false }
        : { text: message, upgrade: false };
  }
}

/**
 * May this account try to add another site? An unknown plan (usage still
 * loading) counts as allowed: the server enforces the limit, and a wrong
 * Free default would block Pro and Agency users.
 */
export function canAddSite(plan: string | null | undefined, siteCount: number): boolean {
  if (!plan) return true;
  const limit = getDomainLimits(plan).monitoredDomains;
  return limit === null || siteCount < limit;
}
