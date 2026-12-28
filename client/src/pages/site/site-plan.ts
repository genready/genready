import { getDomainLimits } from '@shared/plans';

/** The plan of the person includes scans of a whole site. */
export function includesSiteScans(
  user: { plan?: string } | null | undefined,
  isAdmin: boolean,
): boolean {
  return isAdmin || getDomainLimits(user?.plan).siteAnalysesPerMonth !== 0;
}
