import { workerLogger } from '../utils/logger';
import { findSameSite, listDomainsForUser } from './domainService';

/**
 * Has this user added the sites of all these addresses? Only then does a scan
 * ask a site that refused our crawler a second time, with the name of a browser.
 *
 * Added is enough, the site need not be verified. `www.` is the same site, any
 * other subdomain is a site of its own (normalizeHostname). Every doubt is a no:
 * a scan without a user, an address without a site name, a failed read.
 */
export async function areOnOwnSites(
  userId: string | null | undefined,
  urls: string[],
): Promise<boolean> {
  if (!userId || urls.length === 0) return false;
  try {
    const sites = await listDomainsForUser(userId);
    return urls.every((url) => findSameSite(sites, url).match !== undefined);
  } catch (err) {
    workerLogger.warn({ err }, 'Could not check the sites of the user: no second request');
    return false;
  }
}
