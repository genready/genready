import { hydrateRoot, createRoot } from 'react-dom/client';
import { Router } from 'wouter';
import App from './App';
import './index.css';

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
if (dehydratedState !== undefined) {
  hydrateRoot(root, tree);
} else {
  // SPA shell or prerendered snapshot: no server state to resume, mount fresh.
  createRoot(root).render(tree);
}
