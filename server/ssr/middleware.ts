import type { RequestHandler } from 'express';
import { dehydrate, type QueryClient } from '@tanstack/react-query';
import { createQueryClient } from '@/lib/queryClient';
import { matchRoute, enabledRoutes, type SsrRoute } from './routes';
import { buildDocument } from './document';
import { cacheGet, cacheSet, applyNonce } from './htmlCache';

const CACHE_CONTROL = 'public, max-age=300, s-maxage=600, stale-while-revalidate=86400';

export function createSsrMiddleware(deps: {
  renderApp(url: string, queryClient: QueryClient): Promise<string>;
  assetTags: string;
  /** modulepreload hints for this route's page chunk (production only). */
  preloadTagsFor?(route: SsrRoute): string;
}): RequestHandler {
  return async (req, res, next) => {
    if (req.method !== 'GET') return next();

    // matchRoute calls decodeURIComponent, which throws on malformed
    // percent-encoding (`/blog/%zz`). This runs before the try block below and
    // on attacker-controlled paths, so an unguarded call is a 500.
    let matched;
    try {
      matched = matchRoute(req.originalUrl);
    } catch {
      return next();
    }
    if (!matched) return next();
    if (!enabledRoutes(process.env.SSR_ROUTES).has(matched.route.pattern)) return next();

    // One normalized spelling per page, for both the cache key and the render.
    // `/blog/x`, `/blog/x/` and `/blog/%78` are the same page, so they must
    // share one cache entry and produce byte-identical HTML.
    const path = matched.canonicalPath;
    const nonce = (res.locals as { cspNonce?: string }).cspNonce ?? '';

    const cached = cacheGet(path);
    if (cached) {
      return res
        .status(200)
        .set({ 'Content-Type': 'text/html', 'Cache-Control': CACHE_CONTROL })
        .send(applyNonce(cached, nonce));
    }

    try {
      const loaded = await matched.route.load(matched.params);
      if (!loaded) {
        // The route exists but its resource does not (a missing or unpublished
        // article). Still fall through, never render, but tell the static
        // fallback to answer 404 instead of a soft 200.
        (res.locals as { ssrNotFound?: boolean }).ssrNotFound = true;
        return next();
      }

      const queryClient = createQueryClient();
      for (const entry of loaded.entries) {
        queryClient.setQueryData(entry.queryKey as unknown[], entry.data);
      }

      const appHtml = await deps.renderApp(path, queryClient);
      const doc = buildDocument({
        appHtml,
        meta: loaded.meta,
        dehydratedState: dehydrate(queryClient),
        assetTags: deps.assetTags + (deps.preloadTagsFor?.(matched.route) ?? ''),
      });
      queryClient.clear();

      cacheSet(path, doc, matched.route.ttlMs);
      return res
        .status(200)
        .set({ 'Content-Type': 'text/html', 'Cache-Control': CACHE_CONTROL })
        .send(applyNonce(doc, nonce));
    } catch (error) {
      console.error(`[ssr] render failed for ${path}:`, error);
      return next();
    }
  };
}
