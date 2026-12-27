import type { RequestHandler } from 'express';
import { dehydrate, type QueryClient } from '@tanstack/react-query';
import { createQueryClient } from '@/lib/queryClient';
import { matchRoute, enabledRoutes, type SsrRoute } from './routes';
import { buildDocument } from './document';
import { cacheGet, cacheSetter, applyNonce } from './htmlCache';

export const CACHE_CONTROL = 'public, max-age=300, s-maxage=600, stale-while-revalidate=86400';

/**
 * The same URL also answers with markdown (server/ssr/markdown.ts), so caches
 * must key on Accept, and agents get a pointer to the markdown version.
 */
function htmlHeaders(path: string): Record<string, string> {
  return {
    'Content-Type': 'text/html',
    'Cache-Control': CACHE_CONTROL,
    Vary: 'Accept',
    // `path` holds decoded slug params. Node throws on CR, LF or non-Latin-1
    // header bytes, and `>` would end the link target, so encode it.
    Link: `<${encodeURI(path)}>; rel="alternate"; type="text/markdown"`,
  };
}

/** Render a route's React tree with its prefetched queries seeded. */
export async function renderRouteApp(
  path: string,
  entries: ReadonlyArray<{ queryKey: readonly unknown[]; data: unknown }>,
  renderApp: (url: string, queryClient: QueryClient) => Promise<string>,
): Promise<{ appHtml: string; queryClient: QueryClient }> {
  const queryClient = createQueryClient();
  for (const entry of entries) {
    queryClient.setQueryData(entry.queryKey as unknown[], entry.data);
  }
  const appHtml = await renderApp(path, queryClient);
  return { appHtml, queryClient };
}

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
      return res.status(200).set(htmlHeaders(path)).send(applyNonce(cached, nonce));
    }

    try {
      const store = cacheSetter();
      const loaded = await matched.route.load(matched.params);
      if (!loaded) {
        // The route exists but its resource does not (a missing or unpublished
        // article). Still fall through, never render, but tell the static
        // fallback to answer 404 instead of a soft 200.
        (res.locals as { ssrNotFound?: boolean }).ssrNotFound = true;
        return next();
      }

      const { appHtml, queryClient } = await renderRouteApp(path, loaded.entries, deps.renderApp);
      const doc = buildDocument({
        appHtml,
        meta: loaded.meta,
        dehydratedState: dehydrate(queryClient),
        assetTags: deps.assetTags + (deps.preloadTagsFor?.(matched.route) ?? ''),
      });
      queryClient.clear();

      store(path, doc, matched.route.ttlMs);
      return res.status(200).set(htmlHeaders(path)).send(applyNonce(doc, nonce));
    } catch (error) {
      console.error(`[ssr] render failed for ${path}:`, error);
      return next();
    }
  };
}
