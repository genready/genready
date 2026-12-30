import { CLOUD_ADDRESS, selfHost } from './selfHost';

/**
 * The pages that only GenReady Cloud has: prices and payment, texts about the
 * company, the blog and the help, and the agency features. The router of the
 * browser, the server and the server render all ask isHiddenPage().
 */
export const CLOUD_ONLY_PAGES: readonly string[] = [
  '/pricing',
  '/for-agencies',
  '/site-scans',
  '/ai-visibility',
  '/js-rendering',
  '/ai-bot-visits',
  '/wordpress',
  '/bot',
  '/how-the-score-works',
  '/blog',
  '/blog/:slug',
  '/help',
  '/help/:slug',
  '/support',
  '/privacy',
  '/terms',
  '/refund',
  '/profile/billing',
  '/profile/branding',
  '/settings/team',
  '/clients',
  '/client',
  '/client/sites/:domainId',
  '/invite/:token',
  '/print/client-report/:clientId',
];

/** `:name` stands for one segment. A trailing slash and the case do not matter, as in Express. */
const MATCHERS = CLOUD_ONLY_PAGES.map(
  (pattern) => new RegExp(`^${pattern.replace(/:\w+/g, '[^/]+')}/?$`, 'i'),
);

/** The path of a page that only the cloud has. A query or a hash does not matter. */
export function isCloudOnlyPage(path: string): boolean {
  const pathname = path.split(/[?#]/)[0];
  return MATCHERS.some((matcher) => matcher.test(pathname));
}

/** True when this copy answers 404 for the page. Always false in the cloud. */
export function isHiddenPage(path: string): boolean {
  return selfHost() !== null && isCloudOnlyPage(path);
}

/**
 * Where a link to one of our pages goes: to this copy, or to genready.ai for a
 * page that a self-hosted copy does not have, such as the help.
 */
export function cloudPage(path: string): string {
  return isHiddenPage(path) ? `${CLOUD_ADDRESS}${path}` : path;
}
