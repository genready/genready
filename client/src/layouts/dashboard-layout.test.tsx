import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import DashboardLayout from './dashboard-layout';

// Only the shell matters here; the routed pages and sidebar are stubbed so the
// render stays synchronous and off the network.
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock('@/components/analysis-sidebar', () => ({ AnalysisSidebar: () => null }));
vi.mock('@/components/dashboard-overview', () => ({ DashboardOverview: () => null }));
vi.mock('@/pages/report', () => ({ default: () => null }));
vi.mock('@/pages/domains', () => ({ default: () => null }));
vi.mock('@/pages/domain-dashboard', () => ({ default: () => null }));
vi.mock('@/pages/site-analysis-progress', () => ({ default: () => null }));

describe('DashboardLayout', () => {
  // Regression: sr-only labels inside a report are position:absolute. If the
  // scroll container is not positioned they resolve against the page, escape
  // its overflow, and make the window scroll as well - two scrollbars and a
  // blank strip under the layout at the bottom of a long report.
  it('makes the scrolling <main> the containing block for absolute descendants', () => {
    const html = renderToString(
      <Router ssrPath="/">
        <DashboardLayout />
      </Router>,
    );
    const mainClass = html.match(/<main class="([^"]*)"/)?.[1] ?? '';
    expect(mainClass.split(/\s+/)).toEqual(expect.arrayContaining(['relative', 'overflow-y-auto']));
  });
});
