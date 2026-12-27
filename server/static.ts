import express, { type Express } from 'express';
import fs from 'fs';
import path from 'path';
import { isKnownAppPath } from '@shared/appRoutes';
import { preloadTags, readManifest } from './ssr/assetManifest';
import { isSelfHosted } from './selfHost/mode';
import { shellWithOwnAddress } from './utils/ownAddress';
import { apiError, API_ERROR_CODES } from './utils/apiResponse';

/**
 * Authenticated app routes that must never be indexed - the app routes
 * that server/ssr/routes.ts leaves out on purpose.
 *
 * This is an explicit allowlist of noindex paths, NOT "everything that reaches
 * the SPA fallback". Public pages with no prerendered file (`/pricing`,
 * `/docs/api`, `/docs/mcp`) land on the same handler and are indexed in
 * production today, and an SSR route whose render throws falls through to it
 * as well. Keying the header on the path alone means a failed render can never
 * deindex a public page.
 */
const NOINDEX_PREFIXES = [
  '/auth',
  '/forgot-password',
  '/reset-password',
  '/report',
  '/settings',
  '/admin',
  '/profile',
  '/domains',
  '/api-keys',
  '/scheduled-scans',
  '/dashboard',
  '/print',
  '/invite',
  '/clients',
  '/client',
] as const;

/**
 * True when `pathname` is one of the authenticated app routes above, or a
 * sub-path of one. Matching is prefix-on-segment-boundary so `/report/:jobId`
 * matches while the public shareable report `/r/:slug` does not.
 */
export function isNoIndexPath(pathname: string): boolean {
  // Express route matching is case-insensitive by default, so `/Dashboard`
  // serves the same app route and must get the same header.
  const normalized = (pathname.split('?')[0].split('#')[0] || '/').toLowerCase();
  return NOINDEX_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

interface ServeStaticOptions {
  /**
   * Placeholder HTML for the client-rendered report page (the SSR bundle's
   * renderReportShell). Put inside #root so the browser paints the report's
   * outline before any JavaScript runs; the client's createRoot replaces it.
   */
  reportShellMarkup?: string;
}

export function serveStatic(
  app: Express,
  rootDir: string = import.meta.dirname,
  { reportShellMarkup }: ServeStaticOptions = {},
) {
  const distPath = path.resolve(rootDir, 'public');
  const prerenderPath = path.resolve(rootDir, 'prerendered');

  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // Build a Set of prerendered paths at startup (avoid fs.existsSync on every request)
  const prerenderIndex = new Set<string>();
  // The prerendered pages are the ones of the cloud, with its address.
  if (!isSelfHosted() && fs.existsSync(prerenderPath)) {
    (function scan(dir, prefix) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          scan(path.join(dir, entry.name), `${prefix}/${entry.name}`);
        } else if (entry.name.endsWith('.html')) {
          const route = `${prefix}/${entry.name.replace(/\.html$/, '')}`;
          prerenderIndex.add(route);
        }
      }
    })(prerenderPath, '');
    console.log(`[static] ${prerenderIndex.size} prerendered pages loaded`);
  } else {
    console.log(`[static] No prerendered pages found — serving SPA only`);
  }

  const spaFallback = path.resolve(distPath, 'index.html');
  // The cloud sends the file as it is.
  const ownShell =
    isSelfHosted() && fs.existsSync(spaFallback)
      ? shellWithOwnAddress(fs.readFileSync(spaFallback, 'utf-8'))
      : null;

  // Report pages are client-rendered from this shell. Hint their chunks so
  // they download alongside the main bundle; entry-client.tsx fetches the
  // report data at the same time. See server/ssr/assetManifest.ts.
  const manifest = readManifest(distPath);
  const shellWithHints = (...moduleKeys: string[]): string | null => {
    const tags = preloadTags(manifest, ...moduleKeys);
    if (!tags || !fs.existsSync(spaFallback)) return null;
    return shellWithOwnAddress(fs.readFileSync(spaFallback, 'utf-8')).replace(
      '</head>',
      `${tags}</head>`,
    );
  };
  // Only the standalone report gets the placeholder: inside the dashboard the
  // report sits in the dashboard's own layout, which it does not resemble.
  const withPlaceholder = (html: string | null): string | null =>
    html && reportShellMarkup
      ? html.replace('<div id="root"></div>', `<div id="root">${reportShellMarkup}</div>`)
      : html;
  const reportShell = withPlaceholder(shellWithHints('src/pages/report.tsx'));
  const dashboardReportShell = shellWithHints(
    'src/layouts/dashboard-layout.tsx',
    'src/pages/report.tsx',
  );

  // Hashed assets (JS, CSS) — immutable, cache forever (filename changes on content change)
  // Source maps are built ('hidden' in vite.config.ts) for debugging on this
  // host but never served: they would publish the full client source.
  app.use('/assets', (req, res, next) => {
    if (req.path.endsWith('.map')) return res.status(404).end();
    next();
  });

  app.use(
    '/assets',
    express.static(path.join(distPath, 'assets'), {
      maxAge: '1y',
      immutable: true,
      index: false,
    }),
  );

  // The next handler would send the file itself, with the address of the cloud,
  // also for another spelling of its path, such as //index.html or /%69ndex.html.
  if (ownShell) {
    app.get<{ 0: string }>('*', (req, res, next) => {
      if (path.join(distPath, req.params[0]) !== spaFallback) return next();
      res.set('Cache-Control', 'no-cache').type('html').send(ownShell);
    });
  }

  // Other static files (favicon, images) — cache for 1 hour, revalidate
  app.use(
    express.static(distPath, {
      maxAge: '1h',
      index: false,
    }),
  );

  // Serve prerendered HTML when available, SPA shell otherwise
  app.use('*', (req, res) => {
    // Strip query string and hash, normalize trailing slash
    const rawPath = req.originalUrl.split('?')[0].split('#')[0];

    // Every real API route is registered before this handler, so an /api path
    // that reaches it does not exist. Answer in the API's own envelope rather
    // than handing a JSON client the app shell with a 200.
    if (/^\/api(\/|$)/i.test(rawPath)) {
      return apiError(
        res,
        404,
        API_ERROR_CODES.NOT_FOUND,
        'There is no API endpoint at this path.',
      );
    }

    // A path the client router has no page for, or a route SSR matched whose
    // resource is missing (an unpublished or deleted article), is a 404. The
    // shell still goes out so the client renders its not-found view, but the
    // status stops crawlers indexing it. A stale prerendered copy of a
    // missing article must not be served either.
    const notFound = res.locals.ssrNotFound === true || !isKnownAppPath(rawPath);

    if (!notFound && prerenderIndex.size > 0) {
      const cleanPath = (rawPath === '/' ? '/index' : rawPath).replace(/\/$/, '') || '/index';

      if (prerenderIndex.has(cleanPath)) {
        const prerenderFile = path.join(prerenderPath, cleanPath + '.html');
        // Prerendered HTML: cache briefly, allow CDN/proxy caching, revalidate
        res.set('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=86400');
        return res.sendFile(prerenderFile);
      }
    }

    // SPA fallback: no cache, because dynamic routes need fresh auth state.
    res.set('Cache-Control', 'no-cache');
    // Only the authenticated app routes get noindex. Public pages that reach
    // this handler (`/pricing`, `/docs/api`, `/docs/mcp`) are indexed in
    // production today and must stay that way, and an SSR render that throws
    // falls through here too - neither may be deindexed as a side effect.
    if (isNoIndexPath(rawPath)) {
      res.set('X-Robots-Tag', 'noindex, nofollow');
    }
    if (!notFound && reportShell && /^\/report\/[^/]+\/?$/i.test(rawPath)) {
      return res.status(200).type('html').send(reportShell);
    }
    if (!notFound && dashboardReportShell && /^\/dashboard\/report\/[^/]+\/?$/i.test(rawPath)) {
      return res.status(200).type('html').send(dashboardReportShell);
    }
    res.status(notFound ? 404 : 200);
    if (ownShell) return res.type('html').send(ownShell);
    res.sendFile(spaFallback);
  });
}
