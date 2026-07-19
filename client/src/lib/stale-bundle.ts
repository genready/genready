/**
 * sessionStorage key guarding the one-shot auto-reload for stale-bundle errors,
 * so a genuinely broken deploy can never reload-loop the browser.
 */
export const STALE_BUNDLE_RELOAD_GUARD_KEY = 'gr-chunk-reload-attempted';

/**
 * A dynamic-import failure almost always means the browser is holding a stale
 * bundle after a deploy: it is asking for a chunk hash the server no longer
 * has. These are the messages browsers use for that failure across engines.
 * The recovery is simply to reload and pull the fresh index.html.
 */
export function isStaleBundleError(error: Error | null | undefined): boolean {
  const message = `${error?.name ?? ''} ${error?.message ?? ''}`.toLowerCase();
  return (
    message.includes('failed to fetch dynamically imported module') ||
    message.includes('error loading dynamically imported module') ||
    message.includes('loading chunk') ||
    message.includes('importing a module script failed')
  );
}
