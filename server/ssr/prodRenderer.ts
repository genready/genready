import fs from 'fs';
import path from 'path';
import type { QueryClient } from '@tanstack/react-query';
import { preloadTags, readManifest } from './assetManifest';
import type { SsrRoute } from './routes';

// Pull the built client's own hashed <script>/<link> tags out of its
// index.html so SSR responses reference the exact same asset filenames Vite
// produced (content hash changes on every rebuild).
//
// `<link>` is a void element, so matching up to its own closing `>` is a
// complete tag. `<script src="...">` is not: Vite always emits it as
// `<script ...></script>` on one contiguous run, and the mandatory closing
// tag has to be captured too. A naive `[^>]*>` scan cannot cross into it (the
// character class excludes `>` and the pattern only demands one `>` at the
// end), so it silently returns the opening tag alone. An unclosed <script>
// makes the browser treat everything that follows - the rest of <head>, all
// of <body>, including the actual rendered app markup - as inert script text
// until it reaches some later </script> in the document. Requiring the
// closing tag inline for `script` avoids that trap.
export function extractAssetTags(indexHtml: string): string {
  const matches = indexHtml.match(
    /<script[^>]*\/assets\/[^>]*><\/script>|<link[^>]*\/assets\/[^>]*>/g,
  );
  return (matches ?? []).join('\n    ');
}

export async function createProdRenderer() {
  const entry = await import(path.resolve(import.meta.dirname, 'server', 'entry-server.js'));
  const indexHtml = fs.readFileSync(
    path.resolve(import.meta.dirname, 'public', 'index.html'),
    'utf-8',
  );
  // Each page is its own chunk; hint the current page's chunks so they
  // download alongside the main bundle instead of after it.
  const manifest = readManifest(path.resolve(import.meta.dirname, 'public'));
  const preloadCache = new Map<string, string>();
  // Optional extra: a failure here costs only the report page's placeholder,
  // never SSR itself.
  let reportShellMarkup: string | undefined;
  try {
    reportShellMarkup = (entry as { renderReportShell?: () => string }).renderReportShell?.();
  } catch (error) {
    console.error('[ssr] report shell placeholder failed to render:', error);
  }
  return {
    reportShellMarkup,
    assetTags: extractAssetTags(indexHtml),
    preloadTagsFor: (route: SsrRoute) => {
      if (!preloadCache.has(route.clientModule)) {
        preloadCache.set(route.clientModule, preloadTags(manifest, route.clientModule));
      }
      return preloadCache.get(route.clientModule)!;
    },
    renderApp: (url: string, qc: QueryClient) =>
      (entry as { render(u: string, q: QueryClient): Promise<string> }).render(url, qc),
  };
}
