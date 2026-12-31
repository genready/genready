import { hydrateRoot, createRoot } from 'react-dom/client';
import { Router } from 'wouter';
import App, { preloadRoute, warmClientRoute } from './App';
import { queryClient } from './lib/queryClient';
import { prefetchReport, reportIdFromPath } from './lib/report-prefetch';
import {
  installClientErrorReporting,
  reportClientError,
  reportRecoverableError,
} from './lib/client-errors';
import { isLeavingPage, LEAVING_MS, watchLeaving } from './lib/leaving-page';
import { isStaleBundleError, reloadOnce } from './lib/stale-bundle';
import './index.css';

installClientErrorReporting();
watchLeaving();

const dehydratedState = (window as unknown as { __QUERY_STATE__?: unknown }).__QUERY_STATE__;
const root = document.getElementById('root')!;

const tree = (
  <Router>
    <App dehydratedState={dehydratedState} />
  </Router>
);

// Hydrate only when THIS response was server-rendered. `__QUERY_STATE__` is
// written by server/ssr/document.ts and by nothing else, so it is the only
// reliable signal.
//
// Not `root.hasChildNodes()`: the 57 build-time pages in dist/prerendered
// (served by server/static.ts) also arrive with a populated #root, but
// scripts/prerender.cjs captures the DOM *after* hydration and ships no
// dehydrated state. Hydrating those against an empty query cache produces a
// structural mismatch, a full client re-render, and console errors - on `/`,
// `/blog`, `/help` and every article, with SSR_ROUTES empty.
//
// Report pages: start their data and their code now, together, instead of
// chunk -> mount -> status request -> report request one after the other.
const reportId = reportIdFromPath(window.location.pathname);
if (reportId) void prefetchReport(queryClient, reportId);
warmClientRoute(window.location.pathname);

/** The time before the second try to load the script of the page. */
const RETRY_MS = 1_000;

// Server-rendered pages are split into chunks (see lib/split-route.tsx). Load
// the current page's chunk before hydrating, so the first client render
// matches the server's HTML. Without the chunk, the text of the server stays
// on the screen: React would remove it and show an error. Links still work.
async function start(): Promise<void> {
  const load = () => preloadRoute(window.location.pathname);
  let failed = await load();
  if (failed && root.hasChildNodes()) {
    if (isStaleBundleError(failed.error as Error)) {
      await new Promise((resolve) => setTimeout(resolve, isLeavingPage() ? LEAVING_MS : RETRY_MS));
      failed = await load();
      if (failed && isStaleBundleError(failed.error as Error) && reloadOnce()) return;
    }
    if (failed) return reportClientError('render', failed.error);
  }
  if (dehydratedState !== undefined) {
    hydrateRoot(root, tree, { onRecoverableError: reportRecoverableError });
  } else {
    // SPA shell or prerendered snapshot: no server state to resume, mount fresh.
    createRoot(root).render(tree);
  }
}
void start();
