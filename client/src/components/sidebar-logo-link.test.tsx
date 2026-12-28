import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AnalysisSidebar } from './analysis-sidebar';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ isAuthenticated: false, user: null }),
}));
vi.mock('@/hooks/use-usage', () => ({ useUsage: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => {} }) }));

function render(node: JSX.Element, path: string): string {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath={path}>{node}</Router>
    </QueryClientProvider>,
  );
}

/** href of the <a> that wraps the logo image with the given test id. */
function logoHref(html: string, testId: string): string | undefined {
  const re = new RegExp(`<a [^>]*href="([^"]*)"[^>]*>(?:(?!</a>).)*data-testid="${testId}"`, 's');
  return html.match(re)?.[1];
}

describe('sidebar logo link', () => {
  it('opens the homepage from the desktop sidebar inside the dashboard', () => {
    const html = render(<AnalysisSidebar isCollapsed={false} onToggle={() => {}} />, '/dashboard');
    expect(logoHref(html, 'sidebar-logo-expanded')).toBe('/');
  });

  it('opens the homepage from the mobile drawer inside the dashboard', () => {
    const html = render(
      <AnalysisSidebar isCollapsed={false} onToggle={() => {}} isMobile isOpen />,
      '/dashboard',
    );
    expect(logoHref(html, 'sidebar-logo-mobile')).toBe('/');
  });

  // The sidebar also renders on the top-level /report/:jobId page.
  it('opens the homepage outside the dashboard too', () => {
    const html = render(<AnalysisSidebar isCollapsed={false} onToggle={() => {}} />, '/report/abc');
    expect(logoHref(html, 'sidebar-logo-expanded')).toBe('/');
  });
});
