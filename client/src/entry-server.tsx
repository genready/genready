import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import type { QueryClient } from '@tanstack/react-query';
import App, { preloadRoute } from './App';

export async function render(url: string, queryClient: QueryClient): Promise<string> {
  // Each public page is its own chunk (see splitRoute). renderToString cannot
  // wait for an import, so load the page first; it then renders synchronously.
  await preloadRoute(url);
  return renderToString(
    <Router ssrPath={url}>
      <App queryClient={queryClient} />
    </Router>,
  );
}
