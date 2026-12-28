import { CLOUD_CRAWLER, SELF_HOST_CRAWLER } from '@shared/crawlerName';
import { version } from '../../package.json';
import { isSelfHosted } from '../selfHost/mode';

/**
 * The one name GenReady gives when it reads a customer's page: on the plain
 * fetch, in the headless render, and on every probe around them. It is the
 * name the public /bot page documents, so a site owner can allow or block it.
 *
 * It has to be the same everywhere. The JavaScript gap compares the plain
 * fetch with the render, and a site that treats two names differently would
 * show up as a gap that is not there.
 *
 * A self-hosted copy has a name of its own, so a site owner can tell our
 * requests from the ones of a copy that somebody else runs.
 */
export const GENREADY_BOT_USER_AGENT = isSelfHosted()
  ? `Mozilla/5.0 (compatible; ${SELF_HOST_CRAWLER}/${version}; +https://genready.ai/bot)`
  : 'Mozilla/5.0 (compatible; GenReadyBot/1.0; +https://genready.ai/bot)';

/**
 * The names our site crawler obeys in robots.txt. A page is read only when
 * every name may read it. These are the short names, not the header above:
 * see crawlerRobots.ts. A self-hosted copy obeys both: an owner who blocked
 * GenReadyBot does not want its copies either.
 */
export const ROBOTS_TOKENS: readonly string[] = isSelfHosted()
  ? [CLOUD_CRAWLER, SELF_HOST_CRAWLER]
  : [CLOUD_CRAWLER];

/**
 * Headers for fetching a page the way a crawler does. The Accept header is
 * not decoration: without one, bot management answers a challenge page (403)
 * where the same request with it gets the page.
 */
export function crawlerPageHeaders(): Record<string, string> {
  return {
    'User-Agent': GENREADY_BOT_USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  };
}

/**
 * A browser name, for one case only: the site refused GenReadyBot, and the
 * user of the scan has added it to their sites (server/services/ownSites.ts).
 * For every other site the refusal is the answer.
 *
 * Asking again under this name tells a block of crawlers the site does not know
 * (the browser name gets the page) from a block of everything that comes from
 * our network (it does not). The report says when its content was read this way.
 */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function browserPageHeaders(): Record<string, string> {
  return {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
}

/** Answers that turn a client away: unauthorized, payment required (pay per crawl), forbidden. */
export const REFUSAL_STATUSES: ReadonlySet<number> = new Set([401, 402, 403]);
