// @vitest-environment jsdom
/**
 * The shared report with the real header and the real account query. The other
 * tests replace both, and so did not see that the page and the header could keep
 * each other loading.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route } from 'wouter';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  notFound,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
} from '@/components/search-console/test-utils';
import { DOMAIN } from '@/components/ai-visibility/test-fixtures';
import SharedSiteReport from './shared-site-report';
import { h1 } from './test-utils';

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

afterEach(cleanup);

describe('a site that is not there, while the account request fails', () => {
  it('says so, and does not ask for the account again and again', async () => {
    const fetch = stubFetch({
      [`/api/domains/${DOMAIN}`]: notFound,
      '/api/auth/user': { status: 500, body: { message: 'Down' } },
    });
    window.history.pushState({}, '', `/domains/${DOMAIN}`);
    // As the app: a failed request is not sent again by itself.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <Route path="/domains/:id" component={SharedSiteReport} />
      </QueryClientProvider>,
    );
    const asked = () => requestedPaths(fetch).filter((path) => path === '/api/auth/user').length;
    await settle();
    const before = asked();
    await settle();
    await settle();

    expect(h1()).toEqual(['Site not found']);
    expect(asked()).toBe(before);
    expect(before).toBeLessThanOrEqual(2);
  });
});
