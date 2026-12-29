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
vi.mock('@/pages/domains', () => ({ default: () => <h1>All my sites</h1> }));
vi.mock('@/pages/site/site-page', () => ({ default: () => <h1>One site</h1> }));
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

async function open(path: string, width = DESKTOP, routes: Routes = {}) {
  vi.stubGlobal('innerWidth', width);
  window.history.pushState({}, '', path);
  stubFetch({ ...DATA, ...routes });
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
async function pressEscape() {
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
  await settle();
}
const picker = () =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('example.com'),
  ) as HTMLElement;
async function addSiteFromPicker() {
  picker().focus();
  await act(async () => {
    picker().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  const add = [...document.querySelectorAll('[role="menuitem"]')].find((el) =>
    el.textContent?.includes('Add a site'),
  );
  await click(add);
}
const main = () => document.querySelector('main') as HTMLElement;
const drawer = () => document.querySelector('[role="dialog"]');
const breadcrumb = () =>
  [...document.querySelectorAll('nav[aria-label="Breadcrumb"] li')].map((li) =>
    li.textContent?.replace('/', ''),
  );

beforeEach(() => {
  localStorage.clear();
  // The site picker stands in the sidebar while the list of sites is closed.
  localStorage.setItem('genready_sidebar_lists', JSON.stringify({ sites: false }));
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

describe('the width of the sidebar', () => {
  const edge = () => document.querySelector<HTMLElement>('[role="separator"]')!;
  const width = () => edge().getAttribute('aria-valuenow');
  const press = (key: string) =>
    act(
      async () => void edge().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
    );
  const point = (type: string, clientX: number) =>
    act(async () => void edge().dispatchEvent(new MouseEvent(type, { clientX, bubbles: true })));

  beforeEach(() => {
    let held = false;
    HTMLElement.prototype.setPointerCapture = () => void (held = true);
    HTMLElement.prototype.hasPointerCapture = () => held;
  });

  it('comes back after a reload', async () => {
    localStorage.setItem('genready_sidebar_width', '400');
    await open('/dashboard/domains');
    expect(width()).toBe('400');
  });

  it('follows the pointer while the edge is held', async () => {
    await open('/dashboard/domains');
    expect(width()).toBe('288');
    await point('pointermove', 400);
    expect(width()).toBe('288');
    await point('pointerdown', 288);
    await point('pointermove', 400);
    expect(width()).toBe('400');
    expect(localStorage.getItem('genready_sidebar_width')).toBe('400');
  });

  it('changes with the arrow keys, Home and End, and a double click sets it back', async () => {
    await open('/dashboard/domains');
    await press('ArrowRight');
    expect(width()).toBe('304');
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(width()).toBe('272');
    await press('End');
    expect(width()).toBe('480');
    await press('Home');
    expect(width()).toBe('220');
    await point('dblclick', 220);
    expect(width()).toBe('288');
  });

  it('is not there on a phone', async () => {
    await open('/dashboard/domains', PHONE);
    expect(edge()).toBeNull();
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

describe('"Add a site" in the site picker', () => {
  it.each([
    ['the dialog', 'pro3', 'Scan the site'],
    ['the site limit', 'free', 'You have reached your site limit'],
  ])('opens %s, and Escape goes back to the picker', async (_name, plan, title) => {
    const usage = { body: { plan, scansToday: 0, dailyCap: null } };
    await open('/dashboard/domains/7', DESKTOP, { '/api/usage': usage });
    await addSiteFromPicker();
    await vi.waitFor(() => expect(pageText()).toContain(title));
    expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
    await pressEscape();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(picker());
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

  it('closes the drawer also for the entry of the open page', async () => {
    await openDrawer();
    const sites = [...document.querySelectorAll('[role="dialog"] a')].find(
      (a) => a.getAttribute('aria-current') === 'page',
    );
    await click(sites);
    expect(drawer()).toBeNull();
    expect(window.location.pathname).toBe('/dashboard/domains');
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
    buttonByName('Menu')?.focus();
    await click(buttonByName('Menu'));
    await addSiteFromPicker();
    await vi.waitFor(() => expect(pageText()).toContain('Scan the site'));
    expect(pageText()).not.toContain('Help and docs');
    expect(document.activeElement).toBe(document.querySelector('[placeholder="example.com"]'));
    await pressEscape();
    expect(drawer()).toBeNull();
    expect(document.activeElement).toBe(buttonByName('Menu'));
  });
});
