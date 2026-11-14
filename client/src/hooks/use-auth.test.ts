// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { finishLogout } from './use-auth';
import { getSessionId } from '@/lib/session';

describe('finishLogout', () => {
  // The browser session id keys anonymous scan history. Kept across a
  // logout, the next account to sign in on this browser inherited it.
  it('gives the browser a new session id', () => {
    const before = getSessionId();
    const queryClient = new QueryClient();
    const navigate = vi.fn();

    finishLogout(queryClient, navigate);

    expect(getSessionId()).not.toBe(before);
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('drops every cached query', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['/api/my-reports'], { reports: [{ id: 'r1' }] });

    finishLogout(queryClient, vi.fn());

    expect(queryClient.getQueryData(['/api/my-reports'])).toBeUndefined();
  });
});
