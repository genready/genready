import { isHiddenPage } from './selfHostPages';
import { SITE_PART_NAMES } from './siteParts';

/**
 * Every path the client router renders a real page for, mirrored from the
 * <Route path> declarations in client/src/App.tsx and, for the pages of the
 * signed-in app, in client/src/layouts/dashboard-layout.tsx.
 *
 * The SPA fallback in server/static.ts answers any other path with HTTP 404
 * (the client still renders its not-found view from the same shell). Without
 * this list every unknown URL was a soft 404: a 200 that crawlers can index.
 *
 * shared/appRoutes.test.ts parses both client files and fails when a route is
 * added there but not here, so a new page can never ship answering 404.
 *
 * A self-hosted copy answers 404 for some of them: shared/selfHostPages.ts.
 */
export const APP_ROUTE_PATTERNS: readonly string[] = [
  '/',
  '/auth',
  '/auth/login',
  '/auth/register',
  '/forgot-password',
  '/reset-password',
  '/report/:jobId',
  '/print/report/:jobId',
  '/print/site-analysis/:analysisId',
  '/print/client-report/:clientId',
  '/settings',
  '/settings/team',
  '/clients',
  '/client',
  '/client/sites/:domainId',
  '/invite/:token',
  '/admin',
  '/admin/:section',
  '/admin/analytics/:tab',
  '/profile',
  '/profile/:section',
  '/blog',
  '/blog/:slug',
  '/help',
  '/help/:slug',
  '/support',
  '/privacy',
  '/terms',
  '/pricing',
  '/site-scans',
  '/ai-visibility',
  '/js-rendering',
  '/ai-bot-visits',
  '/for-agencies',
  '/wordpress',
  '/docs/api',
  '/api-keys',
  '/connected-apps',
  '/scheduled-scans',
  '/docs/mcp',
  '/refund',
  '/bot',
  '/how-the-score-works',
  '/domains',
  '/domains/:id/analyze',
  '/domains/:id',
  '/dashboard',
  '/dashboard/scans',
  '/dashboard/report/:jobId',
  '/dashboard/domains/:id/analyze',
  '/dashboard/domains/:id/:part',
  '/dashboard/domains/:id',
  '/dashboard/domains',
];

function segmentSource(segment: string): string {
  // A site has a fixed list of parts. Any other name is a page that does not exist.
  if (segment === ':part') return `(?:${SITE_PART_NAMES.join('|')})`;
  return segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toMatcher(pattern: string): RegExp {
  const body = pattern.split('/').filter(Boolean).map(segmentSource).join('/');
  // Case-insensitive with an optional trailing slash, because Express serves
  // `/Pricing` and `/pricing/` to the same handler and a false 404 on a real
  // page is worse than the soft 200 this replaces.
  return new RegExp(`^/${body}${body ? '/?' : ''}$`, 'i');
}

const MATCHERS = APP_ROUTE_PATTERNS.map((pattern) => ({ pattern, matcher: toMatcher(pattern) }));

/** The pattern of the page that the client router renders for `pathname`, such as `/blog/:slug`. */
export function appRouteOf(pathname: string): string | undefined {
  return MATCHERS.find(({ matcher }) => matcher.test(pathname))?.pattern;
}

/** True when the client router of this copy has a real page for `pathname`. */
export function isKnownAppPath(pathname: string): boolean {
  const clean = pathname.split('?')[0].split('#')[0] || '/';
  return !isHiddenPage(clean) && appRouteOf(clean) !== undefined;
}
