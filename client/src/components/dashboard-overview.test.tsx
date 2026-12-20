import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { DashboardOverview } from './dashboard-overview';
import type { Domain } from '@/lib/api-domains';

vi.mock('@/lib/queryClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/queryClient')>()),
  apiRequest: vi.fn(),
}));

function domain(extra: Partial<Domain> = {}): Domain {
  return {
    id: 'd1',
    userId: 'u1',
    hostname: 'example.com',
    displayName: null,
    clientName: null,
    verificationStatus: 'verified',
    verificationMethod: 'dns',
    verificationToken: 't',
    verifiedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    pausedAt: null,
    ...extra,
  };
}

function render(d: Domain) {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['domains'], { domains: [d] });
  return renderToString(
    <QueryClientProvider client={qc}>
      <Router ssrPath="/dashboard">
        <DashboardOverview />
      </Router>
    </QueryClientProvider>,
  );
}

describe('DashboardOverview site cards', () => {
  it('labels a WordPress site with badge and plugin version', () => {
    const html = render(
      domain({
        connectedVia: 'wordpress',
        pluginVersion: '1.0.0',
        lastSeenAt: new Date().toISOString(),
      }),
    );
    expect(html).toContain('example.com');
    expect(html).toContain('WordPress');
    expect(html).toContain('Plugin 1.0.0');
  });

  it('shows no WordPress label for other sites', () => {
    const html = render(domain());
    expect(html).toContain('example.com');
    expect(html).not.toContain('WordPress');
  });
});
