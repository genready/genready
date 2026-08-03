import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import type { QueryClient } from '@tanstack/react-query';
import App from './App';

export async function render(url: string, queryClient: QueryClient): Promise<string> {
  return renderToString(
    <Router ssrPath={url}>
      <App queryClient={queryClient} />
    </Router>,
  );
}
