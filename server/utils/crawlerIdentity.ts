/**
 * The one name GenReady gives when it reads a customer's page: on the plain
 * fetch, in the headless render, and on every probe around them. It is the
 * name the public /bot page documents, so a site owner can allow or block it.
 *
 * It has to be the same everywhere. The JavaScript gap compares the plain
 * fetch with the render, and a site that treats two names differently would
 * show up as a gap that is not there.
 */
export const GENREADY_BOT_USER_AGENT =
  'Mozilla/5.0 (compatible; GenReadyBot/1.0; +https://genready.ai/bot)';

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
