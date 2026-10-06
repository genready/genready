import { describe, it, expect, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { Router, Route } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AnalysisSidebar } from './analysis-sidebar';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ isAuthenticated: false, user: null }),
}));
vi.mock('@/hooks/use-usage', () => ({ useUsage: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }) }));

function render(node: ReactNode, path: string, nested: boolean): string {
  const inner = nested ? (
    <Route path="/dashboard" nest>
      {node}
    </Route>
  ) : (
    node
  );
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath={path}>{inner}</Router>
    </QueryClientProvider>,
  );
}

/** href of the <a> that wraps the logo image with the given test id. */
function logoHref(html: string, testId: string): string | undefined {
  const re = new RegExp(`<a [^>]*href="([^"]*)"[^>]*>(?:(?!</a>).)*data-testid="${testId}"`, 's');
  return html.match(re)?.[1];
}

// Inside the /dashboard nest a plain href="/" resolves to /dashboard, so the
// logo kept users on the dashboard. The logo must open the homepage.
describe('sidebar logo link', () => {
  it('opens the homepage from the desktop sidebar inside the dashboard', () => {
    const html = render(
      <AnalysisSidebar isCollapsed={false} onToggle={() => {}} />,
      '/dashboard',
      true,
    );
    expect(logoHref(html, 'sidebar-logo-expanded')).toBe('/');
  });

  it('opens the homepage from the mobile drawer inside the dashboard', () => {
    const html = render(
      <AnalysisSidebar isCollapsed={false} onToggle={() => {}} isMobile isOpen />,
      '/dashboard',
      true,
    );
    expect(logoHref(html, 'sidebar-logo-mobile')).toBe('/');
  });

  // The sidebar also renders on the top-level /report/:jobId page.
  it('opens the homepage outside the dashboard too', () => {
    const html = render(
      <AnalysisSidebar isCollapsed={false} onToggle={() => {}} />,
      '/report/abc',
      false,
    );
    expect(logoHref(html, 'sidebar-logo-expanded')).toBe('/');
  });
});
