// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch } from 'wouter';
import { getQueryFn } from '@/lib/queryClient';
import { badgeVariants } from '@/components/ui/badge';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
} from '@/components/search-console/test-utils';

vi.mock('@/components/rich-text-editor', () => ({ RichTextEditor: () => null }));

import type { Overview } from '@/components/admin/use-overview';

const { default: AdminPage } = await import('./admin');

const report = (status: string) => ({
  id: status,
  url: `https://example.com/${status}`,
  status,
  overallScore: null,
  userEmail: 'ada@example.com',
  channel: 'agent',
  sessionId: null,
  createdAt: '2026-12-30T10:00:00Z',
});

const OVERVIEW: Overview = {
  from: '2027-01-08',
  bucket: 'day',
  totalAccounts: 37,
  totalScans: 812,
  accounts: { now: 3, before: 1 },
  scans: { now: 9, before: 0 },
  active: { now: 2, before: null },
  activeFrom: '2026-12-31',
  finished: { complete: 7, failed: 2 },
  origins: {
    web: 1,
    claude: 2,
    claude_code: 0,
    chatgpt: 0,
    other_agent: 0,
    wordpress: 0,
    invite: 0,
  },
  channels: { web: 1, agent: 1, wordpress: 0, api: 0 },
  accountColumns: [],
  scanChannels: { web: 4, agent: 5, wordpress: 0, api: 0 },
  scanColumns: [],
  topDomains: [{ domain: 'shop.example', count: 5 }],
  planDistribution: {},
};

async function open(path: string, role = 'admin') {
  window.history.replaceState(null, '', path);
  // jsdom has no ResizeObserver, and the charts need one.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const fetched = stubFetch({
    '/api/auth/user': { body: { id: 'u1', name: 'Ada', role, plan: 'pro1' } },
    '/api/public-settings': { body: {} },
    '/api/admin/analytics/overview': { body: OVERVIEW },
    '/api/admin/analytics/power-users': { body: [] },
    '/api/admin/analytics/recent-reports': {
      body: ['complete', 'failed', 'cancelled', 'processing'].map(report),
    },
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, queryFn: getQueryFn({ on401: 'returnNull' }) } },
  });
  // The same three routes as App.tsx.
  await render(
    <QueryClientProvider client={client}>
      <Switch>
        <Route path="/admin" component={AdminPage} />
        <Route path="/admin/:section" component={AdminPage} />
        <Route path="/admin/analytics/:tab" component={AdminPage} />
      </Switch>
    </QueryClientProvider>,
  );
  return Object.assign(() => requestedPaths(fetched).map((address) => address.split('?')[0]), {
    addresses: () => requestedPaths(fetched),
  });
}

const nav = (label: string) => document.querySelector(`nav[aria-label="${label}"]`);
const linksOf = (label: string) =>
  [...(nav(label)?.querySelectorAll('a') ?? [])].map((link) => link.textContent?.trim());
const linkOf = (label: string, name: string) =>
  [...(nav(label)?.querySelectorAll('a') ?? [])].find((link) => link.textContent?.trim() === name);
const currentOf = (label: string) =>
  nav(label)?.querySelector('[aria-current="page"]')?.textContent?.trim();
const title = () => document.querySelector('h1')?.textContent;

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('matchMedia', () => ({ addEventListener() {}, removeEventListener() {} }));
});
afterEach(cleanup);

it('says "Sign out", as the rest of the app', async () => {
  await open('/admin');
  expect(buttonByName(/sign out/i)?.textContent?.trim()).toBe('Sign out');
});

it('has the sections in the sidebar and marks the open one', async () => {
  await open('/admin');
  expect(linksOf('Admin')).toEqual([
    'AI settings',
    'AI prompts',
    'Articles',
    'Users and credits',
    'Analytics',
    'Resets',
    'Back to the app',
  ]);
  expect(currentOf('Admin')).toBe('AI settings');
  expect(title()).toBe('AI settings');

  await click(linkOf('Admin', 'Resets'));
  expect(window.location.pathname).toBe('/admin/resets');
  expect(currentOf('Admin')).toBe('Resets');
  expect(title()).toBe('Resets');
});

it('shows an editor only the articles', async () => {
  await open('/admin', 'editor');
  expect(linksOf('Admin')).toEqual(['Articles', 'Back to the app']);
  expect(title()).toBe('Articles');
});

it('has no page for a section that the person may not see', async () => {
  await open('/admin/analytics', 'editor');
  expect(nav('Admin')).toBeNull();
  expect(pageText()).toMatch(/not found/i);
});

it('keeps an article that a person writes while another section is open', async () => {
  await open('/admin/articles');
  await click(buttonByName('New Article'));
  const field = document.querySelector<HTMLInputElement>('input#title')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Draft');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(linkOf('Admin', 'Analytics'));
  await click(linkOf('Analytics', 'Errors'));
  await click(linkOf('Admin', 'Articles'));
  expect(document.querySelector<HTMLInputElement>('input#title')?.value).toBe('Draft');
});

it('opens one tab of the analytics at a time and loads only its numbers', async () => {
  const asked = await open('/admin/analytics');
  expect(linksOf('Analytics')).toEqual([
    'Accounts and scans',
    'Visitors',
    'Activation and return',
    'Features',
    'Plans and churn',
    'Errors',
  ]);
  expect(currentOf('Analytics')).toBe('Accounts and scans');
  expect(asked()).toContain('/api/admin/analytics/overview');
  expect(asked()).not.toContain('/api/admin/analytics/funnel');

  await click(linkOf('Analytics', 'Visitors'));
  expect(window.location.pathname).toBe('/admin/analytics/visitors');
  expect(currentOf('Analytics')).toBe('Visitors');
  expect(currentOf('Admin')).toBe('Analytics');
  expect(asked()).toContain('/api/admin/analytics/funnel');
  expect(pageText()).not.toContain('Recent Reports');
});

it('opens a tab from its address', async () => {
  await open('/admin/analytics/features');
  expect(currentOf('Analytics')).toBe('Features');
  expect(pageText()).toContain('MCP tools');
});

it('keeps the choice between real users and everyone from tab to tab', async () => {
  await open('/admin/analytics');
  await click(buttonByName('Everyone'));
  await click(linkOf('Analytics', 'Errors'));
  await click(linkOf('Analytics', 'Accounts and scans'));
  expect(buttonByName('Everyone')?.getAttribute('aria-pressed')).toBe('true');
});

async function choose(field: Element | null | undefined, value: string) {
  await act(async () => {
    const own = Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(own, 'value')!.set!.call(field, value);
    field!.dispatchEvent(
      new Event(field!.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
    );
  });
  await settle();
}

it('asks for the period of the address, and keeps it from tab to tab', async () => {
  const asked = await open('/admin/analytics');
  const menu = () => document.querySelector('select')!;
  expect(menu().value).toBe('30d');
  expect(asked.addresses()).toContain('/api/admin/analytics/overview?who=people&range=30d');

  await choose(menu(), '7d');
  expect(window.location.search).toBe('?range=7d');
  expect(asked.addresses()).toContain('/api/admin/analytics/overview?who=people&range=7d');
  expect(asked.addresses()).toContain(
    '/api/admin/analytics/recent-reports?limit=50&who=people&range=7d',
  );

  await click(linkOf('Analytics', 'Visitors'));
  expect(window.location.pathname + window.location.search).toBe(
    '/admin/analytics/visitors?range=7d',
  );
  expect(menu().value).toBe('7d');
  expect(asked.addresses()).toContain('/api/admin/analytics/funnel?range=7d');

  await choose(menu(), '30d');
  expect(window.location.search).toBe('');
});

it('asks for the source of the address, and keeps it from tab to tab', async () => {
  const asked = await open('/admin/analytics');
  const source = () => document.querySelectorAll('select')[1];
  const place = () => window.location.pathname + window.location.search;
  const choices = () => [...source().options].map(({ text }) => text);
  expect(source().value).toBe('');
  expect(choices()).toEqual(expect.arrayContaining(['All', 'Website', 'Claude']));
  expect(pageText()).toContain('Where new accounts started');

  await choose(source(), 'claude');
  expect(place()).toBe('/admin/analytics?origin=claude');
  expect(pageText()).toContain('Only accounts that started there');
  // One bar says nothing.
  expect(pageText()).not.toContain('Where new accounts started');
  for (const address of ['overview?who=people', 'recent-reports?limit=50&who=people'])
    expect(asked.addresses()).toContain(`/api/admin/analytics/${address}&range=30d&origin=claude`);

  await choose(document.querySelector('select')!, '7d');
  expect(place()).toBe('/admin/analytics?range=7d&origin=claude');

  // A visitor has other sources than an account.
  await click(linkOf('Analytics', 'Visitors'));
  expect(source().value).toBe('');
  expect(choices()).toEqual(expect.arrayContaining(['All', 'Search engines', 'AI assistants']));
  await choose(source(), 'ai');
  expect(asked.addresses()).toContain('/api/admin/analytics/funnel?range=7d&source=ai');

  await click(linkOf('Analytics', 'Errors'));
  expect(document.querySelectorAll('select')).toHaveLength(1);
  expect(asked.addresses()).toContain('/api/admin/analytics/client-errors?range=7d');

  await click(linkOf('Analytics', 'Features'));
  expect(source().value).toBe('claude');
  expect(asked.addresses()).toContain('/api/admin/analytics/features?range=7d&origin=claude');
  await choose(source(), '');
  expect(place()).toBe('/admin/analytics/features?range=7d&source=ai');
});

it('leaves out a source that is not in the list', async () => {
  const asked = await open('/admin/analytics?origin=x');
  expect(asked.addresses()).toContain('/api/admin/analytics/overview?who=people&range=30d');
});

it('takes dates of its own, and asks for none that are not valid', async () => {
  const asked = await open('/admin/analytics/errors?range=custom&from=2026-12-01&to=2026-12-05');
  const date = (i: number) => document.querySelectorAll('input[type="date"]')[i];
  const errors = (dates: string) => `/api/admin/analytics/client-errors?range=custom&${dates}`;
  expect(asked.addresses()).toContain(errors('from=2026-12-01&to=2026-12-05'));

  await choose(date(0), '2026-12-09');
  expect(pageText()).toContain('Choose a first day');
  expect(window.location.search).toContain('from=2026-12-01');
  await choose(date(1), '2026-12-10');
  expect(pageText()).not.toContain('Choose a first day');
  expect(asked.addresses()).toContain(errors('from=2026-12-09&to=2026-12-10'));
});

it('shows the numbers of the period, where the accounts started and the name of each site', async () => {
  await open('/admin/analytics');
  const text = pageText();
  expect(text).toContain('New accounts3Period before: 1All time: 37');
  // A number that is not known is not a zero.
  expect(text).toContain('Active accounts2Scans');
  expect(text).toContain('7 of 92 failed');
  expect(text).toContain('Claude2');
  expect(text).toContain('Where scans were started');
  expect(text).toContain('AI agent5');
  expect(text).toContain('shop.example');
});

it('has the menu behind a button on a phone, and closes it after a choice', async () => {
  vi.stubGlobal('innerWidth', 390);
  await open('/admin');
  expect(nav('Admin')).toBeNull();
  await click(buttonByName('Menu'));
  await click(linkOf('Admin', 'Analytics'));
  await settle();
  expect(nav('Admin')).toBeNull();
  expect(title()).toBe('Analytics');
});

it('gives a complete scan another badge color than a scan that runs', async () => {
  await open('/admin/analytics');
  const colors = [...document.querySelectorAll('tbody tr')].flatMap((row) => {
    const badge = row.querySelector('td:nth-child(5) > div');
    return badge ? [[badge.textContent, badge.className]] : [];
  });
  expect(colors).toEqual([
    ['complete', badgeVariants({ variant: 'default' })],
    ['failed', badgeVariants({ variant: 'destructive' })],
    ['cancelled', badgeVariants({ variant: 'secondary' })],
    ['processing', badgeVariants({ variant: 'secondary' })],
  ]);
});
