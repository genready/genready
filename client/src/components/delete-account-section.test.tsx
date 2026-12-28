import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { DeleteAccountSection } from './delete-account-section';

const auth = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: auth.user }) }));

const LEAVE_FIRST = 'Leave the team first, then you can delete your account.';
const LEAVE_PORTAL_FIRST = 'Leave the client portal first, then you can delete your account.';

const userWith = (role: 'owner' | 'member' | 'client') => ({
  id: 'u1',
  email: 'ann@example.com',
  name: 'Ann',
  role: 'user',
  plan: 'agency10',
  hasPassword: true,
  account: {
    role,
    plan: 'agency10',
    off: false,
    agencyName: 'Acme',
    clientId: null,
    clientName: null,
  },
});

const render = () =>
  renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath="/profile/account">
        <DeleteAccountSection />
      </Router>
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');

describe('the card to delete an account', () => {
  beforeEach(() => {
    auth.user = null;
  });

  it('shows the delete action to an owner', () => {
    auth.user = userWith('owner');
    const html = render();
    expect(html).toContain('data-testid="button-delete-account"');
    expect(html).not.toContain(LEAVE_FIRST);
  });

  it('hides the delete action from a team member and says to leave the team first', () => {
    auth.user = userWith('member');
    const html = render();
    expect(html).not.toContain('data-testid="button-delete-account"');
    expect(html).toContain(LEAVE_FIRST);
  });

  it('hides the delete action from a client user too (the server answers OWNER_ONLY)', () => {
    auth.user = userWith('client');
    const html = render();
    expect(html).not.toContain('data-testid="button-delete-account"');
    expect(html).toContain(LEAVE_PORTAL_FIRST);
    expect(html).not.toContain(LEAVE_FIRST);
  });

  it('is not there for an admin, who cannot delete the account here', () => {
    auth.user = { ...userWith('owner'), role: 'admin' };
    expect(render()).toBe('');
  });

  it('shows the delete action when an old server answer has no account block', () => {
    auth.user = { ...userWith('owner'), account: undefined };
    expect(render()).toContain('data-testid="button-delete-account"');
  });
});
