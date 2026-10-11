/**
 * Links on the pages that refuse a WordPress connection.
 *
 * A refused user should not be stranded on genready.ai, so the page offers a
 * way back to the GenReady screen in their WordPress admin. That address is
 * built only from a client_id that passes isValidClientIdUrl (https, or http
 * on loopback when local tests allow it), and only from its origin and the
 * install path in front of the REST route. Nothing else from the request ever
 * becomes a link.
 */
import { isValidClientIdUrl } from './clientMetadata';

const WP_ADMIN_PAGE = '/wp-admin/admin.php?page=genready';
const REST_ROUTE = '/genready/v1/client';

/**
 * The install path of a WordPress client document, or null when the URL is
 * not shaped like one. "/blog" for https://example.com/blog/wp-json/..., and
 * "" for a site at the root.
 */
function installPath(url: URL): string | null {
  const wpJson = url.pathname.indexOf('/wp-json/');
  if (wpJson >= 0 && url.pathname.endsWith(`/wp-json${REST_ROUTE}`)) {
    return url.pathname.slice(0, wpJson);
  }
  if (url.searchParams.get('rest_route') === REST_ROUTE) {
    return url.pathname.replace(/\/(index\.php)?$/, '');
  }
  return null;
}

/** Is this a valid client_id at the path the plugin serves its document from? */
export function looksLikeWordPressClientId(clientId: unknown): clientId is string {
  return isValidClientIdUrl(clientId) && installPath(new URL(clientId)) !== null;
}

/** The GenReady page in the site's WordPress admin, or null when the id is not valid. */
export function wordpressAdminUrl(clientId: unknown): string | null {
  if (!isValidClientIdUrl(clientId)) return null;
  const url = new URL(clientId);
  return `${url.origin}${installPath(url) ?? ''}${WP_ADMIN_PAGE}`;
}
