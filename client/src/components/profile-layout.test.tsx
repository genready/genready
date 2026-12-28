// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountView } from '@shared/ee/agency';
import { cleanup, pageText, render } from './search-console/test-utils';

const state = vi.hoisted(() => ({ account: null as AccountView | null }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ isAuthenticated: true, account: state.account }),
  useLogout: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-usage', () => ({ useUsage: () => ({ data: { plan: 'agency10' } }) }));
vi.mock('@/hooks/use-upgrade-nudge', () => ({ useUpgradeNudgeEnabled: () => false }));

const { ProfileLayout } = await import('./profile-layout');

const view = (over: Partial<AccountView>): AccountView => ({
  role: 'owner',
  plan: 'agency10',
  off: false,
  agencyName: null,
  clientId: null,
  clientName: null,
  ...over,
});
const links = () => [...document.querySelectorAll('nav a')].map((a) => a.getAttribute('href'));

afterEach(() => {
  cleanup();
  state.account = null;
});

describe('ProfileLayout menu', () => {
  it('shows an owner on an Agency plan Billing and Team', async () => {
    state.account = view({});
    await render(<ProfileLayout>x</ProfileLayout>);
    expect(links()).toContain('/profile/billing');
    expect(links()).toContain('/settings/team');
  });

  it('shows a member Team and no Billing', async () => {
    state.account = view({ role: 'member' });
    await render(<ProfileLayout>x</ProfileLayout>);
    expect(links()).toContain('/settings/team');
    expect(links()).not.toContain('/profile/billing');
    expect(pageText()).not.toContain('Billing');
  });

  it('shows no Team on another plan or without an account', async () => {
    state.account = view({ plan: 'pro3' });
    await render(<ProfileLayout>x</ProfileLayout>);
    expect(links()).not.toContain('/settings/team');
    cleanup();
    state.account = null;
    await render(<ProfileLayout>x</ProfileLayout>);
    expect(links()).not.toContain('/settings/team');
    expect(links()).toContain('/profile/billing');
  });

  it('names its first page Profile, because the app has its own dashboard', async () => {
    await render(<ProfileLayout>x</ProfileLayout>);
    expect(links()).toContain('/profile');
    expect(pageText()).not.toContain('Dashboard');
  });
});
