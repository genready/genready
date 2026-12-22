// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route, Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  stubFetch,
  type Reply,
} from '@/components/search-console/test-utils';
import { csrf, field, sentBodies, setValue } from '@/components/ai-visibility/test-fixtures';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  loading: false,
  logout: vi.fn(),
}));
vi.mock('@/hooks/use-auth', async (original) => ({
  ...(await original<typeof import('@/hooks/use-auth')>()),
  useAuth: () => ({ user: state.user, isLoading: state.loading, isAuthenticated: !!state.user }),
  useLogout: () => ({ mutate: state.logout, isPending: false }),
}));

const { default: InvitePage } = await import('./invite');

const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const INVITE = `/api/ee/invites/${TOKEN}`;

const read = (over: Record<string, unknown> = {}): Reply => ({
  body: {
    agencyName: 'Acme Agency',
    role: 'member',
    clientName: null,
    email: 'a***@example.com',
    userExists: false,
    ...over,
  },
});

async function show(routes: Record<string, Reply>, user: { id: string } | null = null) {
  state.user = user;
  const mock = stubFetch({ ...csrf, ...routes });
  const { hook, history } = memoryLocation({ path: `/invite/${TOKEN}`, record: true });
  await render(
    <Router hook={hook}>
      <Route path="/invite/:token" component={InvitePage} />
    </Router>,
  );
  return { mock, history: history! };
}

afterEach(() => {
  cleanup();
  state.user = null;
  state.loading = false;
  state.logout.mockClear();
});

describe('Invite page, signed out and no account yet', () => {
  it('shows the agency, the masked email and the sign-up form with the consent box', async () => {
    await show({ [INVITE]: read() });
    expect(pageText()).toContain('Acme Agency');
    expect(pageText()).toContain('a***@example.com');
    expect(field('Username')).toBeDefined();
    expect(field('Password').type).toBe('password');
    const consent = document.querySelector<HTMLInputElement>(
      '[data-testid="checkbox-marketing-consent"]',
    );
    expect(consent?.checked).toBe(false);
    expect(buttonByName('Create account and join')).toBeDefined();
  });

  it('signs up, sends the consent choice and goes to the dashboard', async () => {
    const { mock, history } = await show({
      [INVITE]: read(),
      [`${INVITE}/signup`]: {
        status: 201,
        body: { role: 'member', user: { id: 'u1', email: 'x@example.com', name: 'X' } },
      },
    });
    await setValue(field('Username'), 'newperson');
    await setValue(field('Password'), 'S3cure-pass-phrase');
    await click(document.querySelector('[data-testid="checkbox-marketing-consent"]')!);
    await click(buttonByName('Create account and join'));
    expect(sentBodies(mock, `${INVITE}/signup`)).toEqual([
      { username: 'newperson', password: 'S3cure-pass-phrase', marketingConsent: true },
    ]);
    expect(history.at(-1)).toBe('/dashboard');
  });

  it('sends a client invite to /client after sign-up', async () => {
    const { history } = await show({
      [INVITE]: read({ role: 'client', clientName: 'Beta Ltd' }),
      [`${INVITE}/signup`]: { status: 201, body: { role: 'client', user: { id: 'u1' } } },
    });
    expect(pageText()).toContain('Beta Ltd');
    await setValue(field('Username'), 'newperson');
    await setValue(field('Password'), 'S3cure-pass-phrase');
    await click(buttonByName('Create account and join'));
    expect(history.at(-1)).toBe('/client');
  });

  it('shows the server message when the sign-up is refused', async () => {
    await show({
      [INVITE]: read(),
      [`${INVITE}/signup`]: {
        status: 400,
        body: { code: 'USERNAME_TAKEN', message: 'This username is taken. Choose another one.' },
      },
    });
    await setValue(field('Username'), 'taken');
    await setValue(field('Password'), 'S3cure-pass-phrase');
    await click(buttonByName('Create account and join'));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'This username is taken.',
    );
  });
});

describe('Invite page, signed out with an account', () => {
  it('links to sign in and comes back to the invite', async () => {
    await show({ [INVITE]: read({ userExists: true }) });
    const link = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'Sign in to accept',
    );
    expect(link?.getAttribute('href')).toBe(`/auth/login?returnTo=/invite/${TOKEN}`);
    expect(document.querySelector('input')).toBeNull();
  });
});

describe('Invite page, signed in', () => {
  it('accepts and goes to the dashboard', async () => {
    const { mock, history } = await show(
      { [INVITE]: read({ userExists: true }), [`${INVITE}/accept`]: { body: { role: 'member' } } },
      { id: 'u1' },
    );
    await click(buttonByName('Accept'));
    expect(
      mock.mock.calls.filter(([u, i]) => String(u) === `${INVITE}/accept` && i?.method === 'POST'),
    ).toHaveLength(1);
    expect(history.at(-1)).toBe('/dashboard');
  });

  it('shows the masked email and Sign out when the invite is for another address', async () => {
    await show(
      {
        [INVITE]: read({ userExists: true }),
        [`${INVITE}/accept`]: {
          status: 403,
          body: {
            code: 'INVITE_EMAIL_MISMATCH',
            message: 'This invite is for another email address. Sign in with the invited address.',
          },
        },
      },
      { id: 'u1' },
    );
    await click(buttonByName('Accept'));
    expect(pageText()).toContain('This invite is for another email address.');
    expect(pageText()).toContain('a***@example.com');
    await click(buttonByName('Sign out'));
    expect(state.logout).toHaveBeenCalled();
  });

  it('shows the server message for any other refusal', async () => {
    await show(
      {
        [INVITE]: read({ userExists: true }),
        [`${INVITE}/accept`]: {
          status: 503,
          body: { code: 'BILLING_CHECK_FAILED', message: "We couldn't check your subscription." },
        },
      },
      { id: 'u1' },
    );
    await click(buttonByName('Accept'));
    expect(pageText()).toContain("We couldn't check your subscription.");
    expect(buttonByName('Sign out')).toBeUndefined();
  });
});

describe('Invite page, bad link', () => {
  it('shows the server message for an unknown invite', async () => {
    await show({
      [INVITE]: {
        status: 404,
        body: {
          code: 'INVITE_NOT_FOUND',
          message: 'This invite does not exist, has expired, or was already used.',
        },
      },
    });
    expect(pageText()).toContain('This invite does not exist, has expired, or was already used.');
    expect(buttonByName('Accept')).toBeUndefined();
    expect(document.querySelector('input')).toBeNull();
  });
});
