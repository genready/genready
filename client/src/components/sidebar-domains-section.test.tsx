import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { SidebarDomainsSection } from './sidebar-domains-section';
import type { Domain } from '@/lib/api-domains';

// The section reads the domains list from the query cache; seeding it keeps
// the render synchronous and off the network.
vi.mock('@/lib/queryClient', () => ({ apiRequest: vi.fn() }));

function domain(id: string, hostname: string, extra: Partial<Domain> = {}): Domain {
  return {
    id,
    userId: 'u1',
    hostname,
    displayName: hostname,
    clientName: null,
    verificationStatus: 'verified',
    verificationMethod: 'dns',
    verificationToken: 't',
    verifiedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    pausedAt: null,
    latestScore: null,
    lastAnalyzedAt: null,
    ...extra,
  };
}

function render(domains: Domain[], currentHostname: string | null = null) {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['domains'], { domains });
  return renderToString(
    <QueryClientProvider client={qc}>
      <Router ssrPath="/report/r1">
        <SidebarDomainsSection currentHostname={currentHostname} onAddDomain={() => {}} />
      </Router>
    </QueryClientProvider>,
  );
}

describe('SidebarDomainsSection', () => {
  it('has the title that the app uses for the list', () => {
    expect(render([domain('a', 'a.com')])).toMatch(/<h3[^>]*>Sites<\/h3>/);
  });

  it('shows at most 3 domains, a View all link with the total, and Add a site', () => {
    const html = render(
      ['a', 'b', 'c', 'd'].map((id) => domain(id, `${id}.com`, { latestScore: 60 })),
    );
    expect(html.match(/data-testid="sidebar-domain-link-/g)).toHaveLength(3);
    expect(html).toContain('href="/dashboard/domains"');
    expect(html).toMatch(/View all \(<!-- -->4<!-- -->\)/);
    expect(html).toContain('Add a site');
  });

  it('omits View all when every domain fits', () => {
    const html = render([domain('a', 'a.com'), domain('b', 'b.com')]);
    expect(html).not.toContain('sidebar-domains-view-all');
  });

  it('links to the domain dashboard and shows its score', () => {
    const html = render([domain('abc', 'acme.io', { latestScore: 91 })]);
    expect(html).toContain('href="/dashboard/domains/abc"');
    expect(html).toContain('Site score 91');
  });

  it('marks never-analyzed domains and the site the report belongs to', () => {
    const html = render([domain('m', 'mine.com')], 'mine.com');
    expect(html).toContain('Not scanned yet');
    expect(html).toContain('This site');
  });

  it('invites the first site on an empty account', () => {
    const html = render([]);
    expect(html).toContain('Add a site');
    expect(html).not.toContain('sidebar-domain-link-');
  });
});
