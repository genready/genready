import { appRouteOf } from './appRoutes';
import { campaignFromSearch } from './utm';

/** The parameters of a route that hold the name of a public page, or of a part of a site page. */
const PUBLIC_PARAMETERS: readonly string[] = [':slug', ':section', ':part'];

/** `/invite/abc` is `/invite/:token`, `/blog/a-post` stays, and a path without a page is `/:unknown`. */
export function recordedPath(pathname: string): string {
  const route = appRouteOf(pathname);
  if (route === undefined) return '/:unknown';
  const values = pathname.split('/');
  return route
    .split('/')
    .map((part, i) => (PUBLIC_PARAMETERS.includes(part) ? values[i] : part))
    .join('/');
}

/**
 * The address of a page as statistics and event logs may keep it. The address
 * of a page can hold a secret in its path, its query or its hash, so this
 * keeps only what is known to be public: the route, the name of a public page
 * and the campaign. A new page needs no change here.
 *
 * `ownHost` is the host of this app. Of another site only the query and the
 * hash go. Something that is no address gives an empty string.
 */
export function recordedAddress(address: string, ownHost: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return '';
  }
  const isOwn = url.host === ownHost;
  if (isOwn) url.pathname = recordedPath(url.pathname);
  url.search = isOwn ? new URLSearchParams(campaignFromSearch(url.searchParams)).toString() : '';
  url.hash = '';
  url.username = '';
  url.password = '';
  return url.href;
}
