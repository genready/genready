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

if (root.hasChildNodes()) {
  hydrateRoot(root, tree);
} else {
  // SPA fallback path: there is no server HTML to hydrate, so mount fresh.
  createRoot(root).render(tree);
}
