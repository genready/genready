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

const { default: AdminPage } = await import('./admin');

const report = (status: string) => ({
  id: status,
  url: `https://example.com/${status}`,
  status,
  overallScore: null,
  userEmail: 'ada@example.com',
  sessionId: null,
  createdAt: '2026-12-30T10:00:00Z',
});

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
    '/api/admin/analytics/timeseries': { body: [] },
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
  return () => requestedPaths(fetched).map((address) => address.split('?')[0]);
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
    const badge = row.querySelector('td:nth-child(4) > div');
    return badge ? [[badge.textContent, badge.className]] : [];
  });
  expect(colors).toEqual([
    ['complete', badgeVariants({ variant: 'default' })],
    ['failed', badgeVariants({ variant: 'destructive' })],
    ['cancelled', badgeVariants({ variant: 'secondary' })],
    ['processing', badgeVariants({ variant: 'secondary' })],
  ]);
});
