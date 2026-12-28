// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch } from 'wouter';
import { getQueryFn } from '@/lib/queryClient';
import {
  cleanup,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '@/components/search-console/test-utils';
import { csrf } from '@/components/ai-visibility/test-fixtures';

const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { default: Profile } = await import('./profile');

const user = (over: object = {}) => ({
  body: {
    id: 'u1',
    username: 'ada',
    name: 'Ada',
    email: 'ada@example.com',
    role: 'user',
    plan: 'pro1',
    hasPassword: true,
    ...over,
  },
});
const DATA: Routes = {
  ...csrf,
  '/api/auth/user': user(),
  '/api/usage': {
    body: { plan: 'pro1', scansToday: 4, dailyCap: 100, periodStart: 'Dec 1', periodEnd: 'Dec 31' },
  },
  '/api/domains': { body: { domains: [] } },
  '/api/public-settings': { body: {} },
  '/api/polar/sync': { body: { plan: 'pro1', changed: true } },
  '/api/polar/subscription': { body: { subscription: null } },
};
const scrolled = vi.fn();

async function open(path: string, routes: Routes = {}) {
  window.history.pushState({}, '', path);
  const mock = stubFetch({ ...DATA, ...routes });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, queryFn: getQueryFn({ on401: 'returnNull' }) } },
  });
  await render(
    <QueryClientProvider client={client}>
      <Switch>
        <Route path="/profile" component={Profile} />
        <Route path="/profile/:section" component={Profile} />
      </Switch>
    </QueryClientProvider>,
  );
  return mock;
}
const headings = (level: number) =>
  [...document.querySelectorAll(`h${level}`)].map((h) => h.textContent);

beforeEach(() => {
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled(this.textContent);
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Profile is one page', () => {
  it.each(['/profile', '/profile/account', '/profile/password'])(
    '%s has the plan, the account and the password under one h1',
    async (path) => {
      await open(path);
      expect(headings(1)).toEqual(['Profile']);
      expect(headings(2)).toEqual(['Plan and usage', 'Account', 'Password']);
      const email = document.querySelector<HTMLInputElement>('[data-testid="input-email"]');
      expect(email?.value).toBe('ada@example.com');
      expect(document.querySelector('[data-testid="input-current-password"]')).not.toBeNull();
      expect(document.querySelector('header, footer')).toBeNull();
    },
  );

  it('ends with the deletion of the account, in the size of the other cards', async () => {
    await open('/profile');
    const cardTitles = [...document.querySelectorAll('.tracking-tight:not(h1)')];
    const last = cardTitles.at(-1)!;
    expect(last.textContent).toBe('Delete account');
    expect(last.classList.contains('text-lg')).toBe(true);
    const passwordField = document.querySelector('[data-testid="input-current-password"]')!;
    const order = passwordField.compareDocumentPosition(last);
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['/profile/account', 'Account'],
    ['/profile/password', 'Password'],
  ])('%s goes to its part and puts the focus on the heading', async (path, title) => {
    await open(path);
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled).toHaveBeenCalledWith(title);
    expect(document.activeElement?.textContent).toBe(title);
  });

  it('goes there too when the page is open already', async () => {
    await open('/profile');
    expect(scrolled).not.toHaveBeenCalled();
    await act(async () => window.history.pushState({}, '', '/profile/password'));
    await settle();
    expect(document.activeElement?.textContent).toBe('Password');
  });

  it('goes there also when the usage does not load', async () => {
    await open('/profile/password', { '/api/usage': { status: 500, body: {} } });
    expect(document.activeElement?.textContent).toBe('Password');
  });

  it('tells a person without a password how they sign in', async () => {
    await open('/profile/password', {
      '/api/auth/user': user({ hasPassword: false, googleId: 'g1' }),
    });
    expect(pageText()).toContain('Signed in with Google');
  });

  it('shows the profile for a part that does not exist', async () => {
    await open('/profile/nope');
    expect(headings(1)).toEqual(['Profile']);
    expect(scrolled).not.toHaveBeenCalled();
  });
});

describe('after a payment', () => {
  it('says so, asks for the new plan and cleans the address', async () => {
    const mock = await open('/profile?checkout=success&ref=x');
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Payment received' }));
    expect(window.location.pathname + window.location.search).toBe('/profile?ref=x');
    await settle();
    const paths = requestedPaths(mock);
    expect(paths.filter((p) => p === '/api/polar/sync')).toHaveLength(1);
    expect(paths.filter((p) => p === '/api/usage').length).toBeGreaterThan(1);
    expect(paths.filter((p) => p === '/api/auth/user').length).toBeGreaterThan(1);
  });

  it('does nothing without the word in the address', async () => {
    const mock = await open('/profile');
    expect(toast).not.toHaveBeenCalled();
    expect(requestedPaths(mock)).not.toContain('/api/polar/sync');
  });
});
