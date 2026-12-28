// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ComponentType } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getQueryFn } from '@/lib/queryClient';
import {
  cleanup,
  pageText,
  render,
  stubFetch,
  type Reply,
  type Routes,
} from '@/components/search-console/test-utils';
import ApiKeys from './api-keys';
import ConnectedApps from './connected-apps';
import Profile from './profile';
import ScheduledScans from './scheduled-scans';
import Clients from '@/ee/pages/clients';
import Team from '@/ee/pages/team';

const user = (plan: string): Reply => ({
  body: {
    id: 'u1',
    name: 'Ada',
    email: 'ada@example.com',
    role: 'user',
    plan,
    hasPassword: true,
    account: {
      role: 'owner',
      plan,
      off: false,
      agencyName: null,
      clientId: null,
      clientName: null,
    },
  },
});
const DATA: Routes = {
  '/api/usage': { body: { plan: 'agency10', scansToday: 0, dailyCap: null } },
  '/api/domains': { body: { domains: [] } },
  '/api/public-settings': { body: {} },
  '/api/scheduled-scans': { body: { scheduledScans: [] } },
  '/api/oauth/connections': { body: { connections: [] } },
  '/api/keys': { body: { keys: [] } },
  '/api/keys/usage/daily': { body: { days: [] } },
  '/api/ee/clients': { body: { clients: [] } },
  '/api/ee/team': {
    body: {
      seats: 3,
      used: 1,
      owner: { name: 'Ada', email: 'ada@example.com' },
      members: [],
      invites: [],
      canManage: true,
    },
  },
};
const PAGES: [string, string, ComponentType][] = [
  ['/profile', 'Profile', Profile],
  ['/profile/billing', 'Billing', Profile],
  ['/profile/branding', 'Branding', Profile],
  ['/settings/team', 'Team', Team],
  ['/api-keys', 'API keys', ApiKeys],
  ['/connected-apps', 'Connected apps', ConnectedApps],
  ['/scheduled-scans', 'Schedules', ScheduledScans],
  ['/clients', 'Clients', Clients],
];

async function open(path: string, Page: ComponentType, plan: string, routes: Routes = {}) {
  window.history.pushState({}, '', path);
  stubFetch({ ...DATA, '/api/auth/user': user(plan), ...routes });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, queryFn: getQueryFn({ on401: 'returnNull' }) } },
  });
  await render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}
const h1 = () => [...document.querySelectorAll('h1')].map((h) => h.textContent);
/** The headings and the names of the cards under the h1. */
const titles = () =>
  [...document.querySelectorAll('h2, h3, .text-2xl:not(h1)')].map((h) => h.textContent);

afterEach(cleanup);

describe.each(PAGES)('%s', (path, title, Page) => {
  it.each(['agency10', 'free'])('is one page of the layout on the plan %s', async (plan) => {
    await open(path, Page, plan);
    expect(h1()).toEqual([title]);
    expect(document.querySelector('header, footer, main')).toBeNull();
    // The menu of the account is in the sidebar.
    expect(document.querySelector('nav')).toBeNull();
    expect(pageText()).not.toContain('Profile Settings');
  });

  it('does not repeat its title in a card', async () => {
    await open(path, Page, 'agency10');
    expect(titles()).not.toContain(title);
  });
});

describe('the head of a page', () => {
  it('is there while the list loads', async () => {
    window.history.pushState({}, '', '/settings/team');
    stubFetch({}).mockImplementation(() => new Promise<Response>(() => {}));
    await render(<Team />);
    expect(h1()).toEqual(['Team']);
  });

  it('is there when the list does not load', async () => {
    await open('/settings/team', Team, 'agency10', { '/api/ee/team': { status: 500, body: {} } });
    expect(h1()).toEqual(['Team']);
  });
});

describe('Schedules on the free plan', () => {
  it('shows what the paid plans add, and no way to add a schedule', async () => {
    await open('/scheduled-scans', ScheduledScans, 'free');
    const link = [...document.querySelectorAll('a')].find((a) => /upgrade/i.test(a.textContent!));
    expect(link?.getAttribute('href')).toBe('/pricing');
    expect(document.querySelector('button')).toBeNull();
  });
});
