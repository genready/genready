// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { selfHost } from '@shared/selfHost';
import { getQueryFn } from '@/lib/queryClient';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  settle,
  stubFetch,
  type Routes,
} from '@/components/search-console/test-utils';
import DashboardLayout from './dashboard-layout';

// Only the frame matters here. The pages are short, the sidebar is real.
vi.mock('@/components/dashboard-overview', () => ({ DashboardOverview: () => <h1>Scans</h1> }));
vi.mock('@/pages/domains', () => ({ default: () => <h1>All my sites</h1> }));
vi.mock('@/pages/domain-dashboard', () => ({ default: () => <h1>One site</h1> }));
vi.mock('@/pages/site-analysis-progress', () => ({ default: () => <h1>Progress</h1> }));
vi.mock('@/pages/api-keys', () => ({ default: () => <h1>Keys</h1> }));
vi.mock('@shared/selfHost', async (original) => ({
  ...(await original<typeof import('@shared/selfHost')>()),
  selfHost: vi.fn(() => null),
}));

const DATA: Routes = {
  '/api/auth/user': {
    body: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user', plan: 'pro1' },
  },
  '/api/domains': { body: { domains: [{ id: '7', hostname: 'example.com', pausedAt: null }] } },
  '/api/usage': { body: { plan: 'pro3', scansToday: 0, dailyCap: null } },
  '/api/my-reports': { body: { reports: [], total: 1 } },
};
const PHONE = 390;
const DESKTOP = 1440;

async function open(path: string, width = DESKTOP) {
  vi.stubGlobal('innerWidth', width);
  window.history.pushState({}, '', path);
  stubFetch(DATA);
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, queryFn: getQueryFn({ on401: 'returnNull' }) },
    },
  });
  await render(
    <QueryClientProvider client={client}>
      <DashboardLayout />
    </QueryClientProvider>,
  );
}
async function go(path: string) {
  await act(async () => window.history.pushState({}, '', path));
  await settle();
}
const main = () => document.querySelector('main') as HTMLElement;
const drawer = () => document.querySelector('[role="dialog"]');
const breadcrumb = () =>
  [...document.querySelectorAll('nav[aria-label="Breadcrumb"] li')].map((li) =>
    li.textContent?.replace('/', ''),
  );

beforeEach(() => {
  vi.mocked(selfHost).mockReturnValue(null);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(cleanup);

describe('the page area', () => {
  // Regression: sr-only labels inside a report are position:absolute. If the
  // scroll container is not positioned they resolve against the page, escape
  // its overflow, and make the window scroll as well - two scrollbars and a
  // blank strip under the layout at the bottom of a long report.
  it('is the containing block for absolute descendants', async () => {
    await open('/dashboard/domains');
    expect([...main().classList]).toEqual(expect.arrayContaining(['relative', 'overflow-y-auto']));
  });

  it('goes to the top for another path, not for another query', async () => {
    await open('/dashboard/domains');
    main().scrollTop = 500;
    await go('/dashboard/domains?gsc=connected');
    expect(main().scrollTop).toBe(500);
    await go('/api-keys');
    expect(main().scrollTop).toBe(0);
  });

  it('leaves the scrolling to the page when the address names a place', async () => {
    await open('/dashboard/domains');
    main().scrollTop = 500;
    await go('/dashboard/domains/7#issues-heading');
    expect(main().scrollTop).toBe(500);
  });

  it('has the breadcrumb above the page of a site, and none on a list', async () => {
    await open('/dashboard/domains');
    expect(breadcrumb()).toEqual([]);
    await go('/dashboard/domains/7');
    expect(breadcrumb()).toEqual(['Sites', 'example.com']);
    expect(document.querySelectorAll('h1')).toHaveLength(1);
  });
});

describe('the line under the page', () => {
  const links = () =>
    [...document.querySelectorAll('footer a')].map((a) => [a.textContent, a.getAttribute('href')]);

  it('has the help and the legal pages', async () => {
    await open('/dashboard/domains');
    expect(links()).toEqual([
      ['Help', '/help'],
      ['Contact support', '/support'],
      ['Privacy', '/privacy'],
      ['Terms', '/terms'],
    ]);
  });

  it('is the footer of a self-hosted copy there', async () => {
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    await open('/dashboard/domains');
    expect(links().map(([label]) => label)).toContain('Source code');
    expect(pageText()).not.toContain('Terms');
  });
});

describe('on a phone', () => {
  const openDrawer = async () => {
    await open('/dashboard/domains', PHONE);
    buttonByName('Menu')?.focus();
    await click(buttonByName('Menu'));
  };

  it('has the sidebar behind a button with the word Menu', async () => {
    await open('/dashboard/domains', PHONE);
    expect(drawer()).toBeNull();
    expect(pageText()).not.toContain('Help and docs');
    await click(buttonByName('Menu'));
    const title = document.getElementById(drawer()?.getAttribute('aria-labelledby') ?? '');
    expect(title?.textContent).toBe('Menu');
    expect(drawer()?.textContent).toContain('Help and docs');
  });

  it('closes the drawer with Escape and gives the focus back', async () => {
    await openDrawer();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    await settle();
    expect(drawer()).toBeNull();
    expect(document.activeElement).toBe(buttonByName('Menu'));
  });

  it('closes the drawer when another page opens', async () => {
    await openDrawer();
    await go('/api-keys');
    expect(drawer()).toBeNull();
  });

  it('closes only an open menu of the drawer with the first Escape', async () => {
    await openDrawer();
    const help = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Help and docs'),
    ) as HTMLElement;
    help.focus();
    await act(async () => {
      help.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(drawer()).not.toBeNull();
  });

  it('opens the dialog to add a site after the drawer has closed', async () => {
    await open('/dashboard/domains/7', PHONE);
    await click(buttonByName('Menu'));
    const picker = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('example.com'),
    ) as HTMLElement;
    picker.focus();
    await act(async () => {
      picker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const add = [...document.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Add a site'),
    );
    await click(add);
    await vi.waitFor(() => expect(pageText()).toContain('Analyze a full site'));
    expect(pageText()).not.toContain('Help and docs');
  });
});
