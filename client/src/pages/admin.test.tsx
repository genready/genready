// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getQueryFn } from '@/lib/queryClient';
import { badgeVariants } from '@/components/ui/badge';
import { buttonByName, cleanup, render, stubFetch } from '@/components/search-console/test-utils';

vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/components/rich-text-editor', () => ({ RichTextEditor: () => null }));

const { default: AdminPage } = await import('./admin');

const report = (status: string) => ({
  id: status,
  url: `https://example.com/${status}`,
  status,
  overallScore: null,
  userEmail: 'ada@example.com',
  sessionId: null,
  createdAt: '2026-12-30T10:00:00Z',
});

async function open() {
  // jsdom has no ResizeObserver, and the charts need one.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  stubFetch({
    '/api/auth/user': { body: { id: 'u1', name: 'Ada', role: 'admin', plan: 'pro1' } },
    '/api/public-settings': { body: {} },
    '/api/admin/analytics/timeseries': { body: [] },
    '/api/admin/analytics/recent-reports': {
      body: ['complete', 'failed', 'cancelled', 'processing'].map(report),
    },
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, queryFn: getQueryFn({ on401: 'returnNull' }) } },
  });
  await render(
    <QueryClientProvider client={client}>
      <AdminPage />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

it('says "Sign out", as the rest of the app', async () => {
  await open();
  expect(buttonByName(/sign out/i)?.textContent?.trim()).toBe('Sign out');
});

it('gives a complete scan another badge color than a scan that runs', async () => {
  await open();
  const colors = [...document.querySelectorAll('tbody tr')].flatMap((row) => {
    const badge = row.querySelector('td:nth-child(4) > div');
    return badge ? [[badge.textContent, badge.className]] : [];
  });
  expect(colors).toEqual([
    ['complete', badgeVariants({ variant: 'default' })],
    ['failed', badgeVariants({ variant: 'destructive' })],
    ['cancelled', badgeVariants({ variant: 'secondary' })],
    ['processing', badgeVariants({ variant: 'secondary' })],
  ]);
});
