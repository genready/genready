import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import type { QueryClient } from '@tanstack/react-query';
import App, { preloadRoute } from './App';
import { ReportSkeleton } from './components/report-skeleton';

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

/**
 * Placeholder markup for the client-rendered report page. server/static.ts
 * puts it inside #root of the report shell so the browser paints the page's
 * outline before any JavaScript arrives; the client mounts over it.
 */
export function renderReportShell(): string {
  return renderToStaticMarkup(<ReportSkeleton />);
}
