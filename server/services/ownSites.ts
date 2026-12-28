import { workerLogger } from '../utils/logger';
import { findSameSite, listDomainsForUser } from './domainService';

/** Has the user added the site of this address? */
export type OwnSiteCheck = (url: string) => boolean;

/**
 * Reads the sites that this user added. Only for these does a scan ask a site
 * that refused our crawler a second time, with the name of a browser.
 *
 * Added is enough, the site need not be verified. `www.` is the same site, any
 * other subdomain is a site of its own (normalizeHostname). A scan without a user
 * has no sites. Null means that the read failed, so nobody knows the answer.
 */
export async function readOwnSites(
  userId: string | null | undefined,
): Promise<OwnSiteCheck | null> {
  if (!userId) return () => false;
  try {
    const sites = await listDomainsForUser(userId);
    return (url) => isOnOneOf(sites, url);
  } catch (err) {
    workerLogger.warn({ err }, 'Could not read the sites of the user: no second request');
    return null;
  }
}

function isOnOneOf(sites: Awaited<ReturnType<typeof listDomainsForUser>>, url: string): boolean {
  try {
    return findSameSite(sites, url).match !== undefined;
  } catch {
    return false; // an address without a site name
  }
}
