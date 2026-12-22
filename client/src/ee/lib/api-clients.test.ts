import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { CLIENTS_KEY, refreshClientData } from './api-clients';

describe('refreshClientData', () => {
  it('marks the client list, the site list and every site read as stale', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(CLIENTS_KEY, []);
    queryClient.setQueryData(['domains'], { domains: [] });
    queryClient.setQueryData(['domain', 'd1'], { id: 'd1' });
    queryClient.setQueryData(['team'], {});
    await refreshClientData(queryClient);
    expect(queryClient.getQueryState(CLIENTS_KEY)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['domains'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['domain', 'd1'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['team'])?.isInvalidated).toBe(false);
  });
});
