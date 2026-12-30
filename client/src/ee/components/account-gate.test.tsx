// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import type { AccountView } from '@shared/ee/agency';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  requestedPaths,
  stubFetch,
} from '@/components/search-console/test-utils';
import { csrf } from '@/components/ai-visibility/test-fixtures';

const state = vi.hoisted(() => ({
  account: null as AccountView | null,
  loading: false,
  logout: vi.fn(),
  finish: vi.fn(),
}));
vi.mock('@/hooks/use-auth', async (original) => ({
  ...(await original<typeof import('@/hooks/use-auth')>()),
  useAuth: () => ({
    user: state.account ? { id: 'u1' } : null,
    account: state.account,
    isLoading: state.loading,
  }),
  finishLogout: state.finish,
  useLogout: () => ({ mutate: state.logout, isPending: false }),
}));

const { AccountGate } = await import('./account-gate');

const view = (over: Partial<AccountView>): AccountView => ({
  role: 'owner',
  plan: 'agency10',
  off: false,
  agencyName: 'Acme',
  clientId: null,
  clientName: null,
  ...over,
});

async function show(path: string, account: AccountView | null) {
  state.account = account;
  const { hook, history } = memoryLocation({ path, record: true });
  await render(
    <Router hook={hook}>
      <AccountGate>
        <p>THE PAGE</p>
      </AccountGate>
    </Router>,
  );
  return history;
}

afterEach(() => {
  cleanup();
  state.account = null;
  state.loading = false;
  state.logout.mockClear();
  state.finish.mockClear();
});

describe('AccountGate', () => {
  it('sends a client user from the app pages to /client', async () => {
    const client = view({ role: 'client', clientId: 'c1', clientName: 'Beta' });
    for (const path of [
      '/dashboard',
      '/dashboard/scans',
      '/dashboard/domains/7/issues',
      '/domains',
      '/domains/7/analyze',
      '/profile/billing',
      '/settings/team',
      '/clients',
      '/scheduled-scans',
      '/api-keys',
      '/connected-apps',
    ]) {
      const history = await show(path, client);
      expect(history?.at(-1), path).toBe('/client');
      cleanup();
    }
  });

  it('lets a client user stay on /client and on public pages', async () => {
    const client = view({ role: 'client', clientId: 'c1', clientName: 'Beta' });
    expect(await show('/client/sites/1', client)).toEqual(['/client/sites/1']);
    expect(pageText()).toContain('THE PAGE');
  });

  it('lets a client user and a paused member read a shared site report', async () => {
    for (const account of [
      view({ role: 'client', clientId: 'c1', clientName: 'Beta' }),
      view({ role: 'member', off: true }),
    ]) {
      expect(await show('/domains/7', account), account.role).toEqual(['/domains/7']);
      expect(pageText(), account.role).toContain('THE PAGE');
      cleanup();
    }
  });

  it('sends an owner or a member from /client to /dashboard', async () => {
    for (const role of ['owner', 'member'] as const) {
      const history = await show('/client', view({ role }));
      expect(history?.at(-1), role).toBe('/dashboard');
      cleanup();
    }
  });

  it('shows the pause text and both buttons to a paused member, and does not redirect', async () => {
    const history = await show('/domains', view({ role: 'member', off: true }));
    expect(history).toEqual(['/domains']);
    const text = pageText();
    expect(text).toContain('Your seat in this team is paused. Ask the account owner for a seat.');
    expect(text).not.toContain('THE PAGE');
    expect(buttonByName('Leave the team')).toBeDefined();
    expect(buttonByName('Sign out')).toBeDefined();
  });

  it('signs a paused member out', async () => {
    await show('/dashboard', view({ role: 'member', off: true }));
    await click(buttonByName('Sign out'));
    expect(state.logout).toHaveBeenCalled();
  });

  it('leaves the team with POST /api/ee/team/leave', async () => {
    const fetchMock = stubFetch({ ...csrf, '/api/ee/team/leave': { body: {} } });
    await show('/dashboard', view({ role: 'member', off: true }));
    await click(buttonByName('Leave the team'));
    const paths = requestedPaths(fetchMock);
    expect(paths).toContain('/api/ee/team/leave');
    expect(
      fetchMock.mock.calls.find(([u]) => String(u) === '/api/ee/team/leave')?.[1]?.method,
    ).toBe('POST');
    expect(state.finish).toHaveBeenCalled();
  });

  it('shows a paused member the public pages and the invite page', async () => {
    const paused = view({ role: 'member', off: true });
    for (const path of ['/pricing', '/invite/abc']) {
      await show(path, paused);
      expect(pageText(), path).toContain('THE PAGE');
      cleanup();
    }
  });

  it('renders the page for an active member and an owner on the app pages', async () => {
    for (const role of ['owner', 'member'] as const) {
      await show('/dashboard', view({ role }));
      expect(pageText(), role).toContain('THE PAGE');
      cleanup();
    }
  });

  it('renders the page for a signed-out visitor on /pricing and on /dashboard', async () => {
    for (const path of ['/pricing', '/dashboard']) {
      const history = await show(path, null);
      expect(pageText(), path).toContain('THE PAGE');
      expect(history).toEqual([path]);
      cleanup();
    }
  });

  it('renders the page while the account loads', async () => {
    state.loading = true;
    await show('/dashboard', null);
    expect(pageText()).toContain('THE PAGE');
  });
});
