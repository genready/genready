// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { selfHost } from '@shared/selfHost';
import type { SitePart } from '@/lib/app-paths';
import { getQueryFn } from '@/lib/queryClient';
import { useAppMenu } from '@/hooks/use-app-menu';
import {
  cleanup,
  click,
  ok,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '../search-console/test-utils';
import { AppSidebar } from './app-sidebar';

vi.mock('@shared/selfHost', async (original) => ({
  ...(await original<typeof import('@shared/selfHost')>()),
  selfHost: vi.fn(() => null),
}));
const hidden = vi.hoisted(() => ({ parts: new Set<string>() }));
vi.mock('@/hooks/use-hidden-site-parts', () => ({ useHiddenSiteParts: () => hidden.parts }));

const site = (id: string, hostname: string, latestScore: number | null = null) => ({
  id,
  hostname,
  latestScore,
  pausedAt: null,
});
const SITES = [site('7', 'example.com', 93), site('8', 'example.org')];
const user = (over = {}) => ({
  body: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user', plan: 'pro1', ...over },
});
const usage = (over = {}) => ({
  body: { plan: 'pro1', scansToday: 0, dailyCap: null, ...over },
});
const scan = (n: number, over = {}) => ({
  id: `r${n}`,
  url: `https://www.example.net/page-${n}`,
  status: 'complete',
  finalScores: { overall: 60 + n },
  createdAt: '2026-12-28T10:00:00.000Z',
  ...over,
});
const scans = (count: number, total = count) => ({
  body: { reports: Array.from({ length: count }, (_, i) => scan(i + 1)), total },
});
const DATA: Routes = {
  '/api/auth/user': user(),
  '/api/domains': { body: { domains: SITES } },
  '/api/usage': usage(),
  '/api/my-reports': { body: { reports: [], total: 12 } },
  '/api/public-settings': { body: { upgradeNudgeEnabled: true } },
};

let client: QueryClient;
let requests: ReturnType<typeof stubFetch>;
const addSite = vi.fn();

function Menu() {
  return <AppSidebar menu={useAppMenu()} onAddSite={addSite} />;
}

async function open(path: string, routes: Routes = {}, cached: [unknown[], unknown][] = []) {
  window.history.pushState({}, '', path);
  requests = stubFetch({ ...DATA, ...routes });
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, queryFn: getQueryFn({ on401: 'returnNull' }) },
    },
  });
  for (const [key, data] of cached) client.setQueryData(key, data);
  return render(
    <QueryClientProvider client={client}>
      <Menu />
    </QueryClientProvider>,
  );
}

/** The text that a screen reader says. */
function spoken(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((part) => part.remove());
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
const link = (name: string) => [...document.querySelectorAll('a')].find((a) => spoken(a) === name);
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(name));
const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')].map(spoken);
async function openMenu(name: string) {
  const trigger = button(name);
  if (!trigger) throw new Error(`no button ${name}`);
  trigger.focus();
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
  hidden.parts = new Set();
  vi.mocked(selfHost).mockReturnValue(null);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

describe('the lists', () => {
  it('link the start of the app and count the sites and the page scans', async () => {
    await open('/dashboard/scans');
    expect(link('GenReady')?.getAttribute('href')).toBe('/dashboard');
    expect(link('Sites 2')?.getAttribute('href')).toBe('/dashboard/domains');
    expect(link('Page scans 12')?.getAttribute('aria-current')).toBe('page');
    expect(requestedPaths(requests)).toContain('/api/my-reports?limit=10');
    expect(document.querySelector('h1')).toBeNull();
    // Only a site has a site picker.
    expect(button('example.com')).toBeUndefined();
  });

  it('offer to add a site when there is none', async () => {
    await open('/dashboard/scans', { '/api/domains': { body: { domains: [] } } });
    const top = [...document.querySelectorAll('nav a')]
      .filter((a) => !a.closest('li li'))
      .map((a) => a.textContent?.trim());
    expect(top.slice(1, 3)).toEqual(['Page scans 12', 'Sites 0']);
    await click(button('Add a site'));
    expect(addSite).toHaveBeenCalledTimes(1);
  });

  it('do not offer it before the list of sites is known', async () => {
    await open('/dashboard/scans', { '/api/domains': { status: 500, body: {} } });
    expect(button('Add a site')).toBeUndefined();
    expect(link('Sites')).toBeDefined();
  });
});

const SITES_CLOSED = JSON.stringify({ sites: false });
const LISTS_KEY = 'genready_sidebar_lists';

describe('the sites and the page scans in the sidebar', () => {
  const toggle = (name: string) => document.querySelector(`button[aria-label="${name}"]`)!;
  const isOpen = (name: string) => toggle(name).getAttribute('aria-expanded');
  /** The rows of an open list. */
  const rows = (name: string) => {
    const list = document.getElementById(toggle(name).getAttribute('aria-controls')!);
    return [...(list?.querySelectorAll('a') ?? [])];
  };
  const marked = (name: string) =>
    rows(name)
      .filter((a) => a.hasAttribute('aria-current'))
      .map(spoken);
  const manySites = Array.from({ length: 23 }, (_, i) => site(`${i + 1}`, `site${i + 1}.com`));
  const MANY: Routes = { '/api/domains': { body: { domains: manySites } } };

  it('open the list that the page belongs to', async () => {
    await open('/dashboard/domains', { '/api/my-reports': scans(2) });
    expect([isOpen('List of sites'), isOpen('List of page scans')]).toEqual(['true', 'false']);
    cleanup();
    await open('/dashboard/scans', { '/api/my-reports': scans(2) });
    expect([isOpen('List of sites'), isOpen('List of page scans')]).toEqual(['false', 'true']);
    cleanup();
    await open('/profile', { '/api/my-reports': scans(2) });
    expect([isOpen('List of sites'), isOpen('List of page scans')]).toEqual(['false', 'false']);
  });

  it('keep what the person opened and closed', async () => {
    await open('/dashboard/domains', { '/api/my-reports': scans(2) });
    await click(toggle('List of sites'));
    await click(toggle('List of page scans'));
    expect(rows('List of sites')).toEqual([]);
    cleanup();
    await open('/dashboard/domains', { '/api/my-reports': scans(2) });
    expect([isOpen('List of sites'), isOpen('List of page scans')]).toEqual(['false', 'true']);
  });

  it('work when the browser refuses the storage', async () => {
    const blocked = (key: string) => {
      if (key === LISTS_KEY) throw new Error('SecurityError');
      return null;
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    await open('/dashboard/domains');
    await click(toggle('List of sites'));
    expect(isOpen('List of sites')).toBe('false');
  });

  it('show each site with its score, without a link to all when all are there', async () => {
    await open('/dashboard/domains');
    expect(rows('List of sites').map((a) => [spoken(a), a.getAttribute('href')])).toEqual([
      ['93 example.com', '/dashboard/domains/7'],
      ['No score example.org', '/dashboard/domains/8'],
    ]);
  });

  it('show 10 of many, and a link to all of them', async () => {
    await open('/dashboard/domains', MANY);
    const sites = rows('List of sites');
    expect(sites).toHaveLength(11);
    expect([spoken(sites[10]), sites[10].getAttribute('href')]).toEqual([
      'See all 23 sites',
      '/dashboard/domains',
    ]);
    cleanup();
    await open('/dashboard/scans', { '/api/my-reports': scans(10, 15) });
    const pages = rows('List of page scans');
    expect(pages).toHaveLength(11);
    expect([spoken(pages[10]), pages[10].getAttribute('href')]).toEqual([
      'See all 15 page scans',
      '/dashboard/scans',
    ]);
  });

  it('mark the open site in every part of it, and keep the part for another site', async () => {
    await open('/dashboard/domains/7/issues');
    expect(marked('List of sites')).toEqual(['93 example.com']);
    expect(link('No score example.org')?.getAttribute('href')).toBe('/dashboard/domains/8/issues');
    // One entry is the open page. The site is only the place around it.
    const pages = [...document.querySelectorAll('[aria-current="page"]')];
    expect(pages.map(spoken)).toEqual(['Issues and fixes']);
  });

  it('show the open site also when it is not one of the first 10', async () => {
    await open('/dashboard/domains/20', MANY);
    expect(rows('List of sites')).toHaveLength(11);
    expect(marked('List of sites')).toEqual(['No score site20.com']);
  });

  it('name a page scan on one line: its score or state, its path and its site', async () => {
    const reports = [
      scan(1),
      scan(2, { url: 'https://example.net/', status: 'processing', finalScores: null }),
      scan(3, { status: 'failed', finalScores: null }),
      scan(4, { finalScores: null }),
    ];
    await open('/dashboard/scans', { '/api/my-reports': { body: { reports, total: 4 } } });
    const list = rows('List of page scans');
    expect(list.map(spoken)).toEqual([
      '61 /page-1 example.net, Dec 28',
      'Scanning example.net',
      'Failed /page-3 example.net',
      'No score /page-4 example.net, Dec 28',
    ]);
    // The day has no place on the line. The tooltip has it, with the full address.
    expect(list.map((a) => a.title)).toEqual([
      'https://www.example.net/page-1\nDec 28',
      'https://example.net/\nScanning',
      'https://www.example.net/page-3\nFailed',
      'https://www.example.net/page-4\nDec 28',
    ]);
    expect(list[0].querySelector('.block')).toBeNull();
  });

  it('mark the open page scan, and not the entry above it', async () => {
    const cached: [unknown[], unknown][] = [[['/api/report', 'r2'], scan(2, { domainId: null })]];
    await open('/dashboard/report/r2', { '/api/my-reports': scans(3) }, cached);
    expect(marked('List of page scans')).toEqual(['62 /page-2 example.net, Dec 28']);
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    await click(toggle('List of page scans'));
    expect(link('Page scans 3')?.getAttribute('aria-current')).toBe('page');
  });

  it('show an older page scan while it is open', async () => {
    const cached: [unknown[], unknown][] = [[['/api/report', 'r40'], scan(40, { domainId: null })]];
    await open('/dashboard/report/r40', { '/api/my-reports': scans(10, 60) }, cached);
    expect(rows('List of page scans')).toHaveLength(11);
    expect(marked('List of page scans')).toEqual(['100 /page-40 example.net, Dec 28']);
  });

  it('have no button without a site or a page scan', async () => {
    await open('/dashboard/scans', { '/api/domains': { body: { domains: [] } } });
    expect(toggle('List of sites')).toBeNull();
  });
});

describe('the site picker', () => {
  beforeEach(() => localStorage.setItem(LISTS_KEY, SITES_CLOSED));

  it('gives its place to the name of the site while the list of sites is open', async () => {
    localStorage.clear();
    await open('/dashboard/domains/7');
    expect(document.querySelector('[data-testid="site-picker"]')).toBeNull();
    expect([...document.querySelectorAll('nav p')].map(spoken)).toContain('example.com');
  });

  it('names the open site and lists every site, with a way to add one', async () => {
    await open('/dashboard/domains/7');
    await openMenu('example.com');
    expect(menuItems()).toEqual([
      '93 example.com',
      'No score example.org',
      'All sites',
      'Add a site',
    ]);
    expect(link('All sites')?.getAttribute('href')).toBe('/dashboard/domains');
  });

  it('tells a screen reader which site is open', async () => {
    await open('/dashboard/domains/7');
    await openMenu('example.com');
    const marked = [...document.querySelectorAll('[role="menuitem"][aria-current]')];
    expect(marked.map((el) => [spoken(el), el.getAttribute('aria-current')])).toEqual([
      ['93 example.com', 'true'],
    ]);
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });

  it('has a name when the list of sites does not load', async () => {
    await open('/dashboard/domains/7', { '/api/domains': { status: 500, body: {} } });
    const picker = document.querySelector('[data-testid="site-picker"]')!;
    expect(spoken(picker)).toBe('Site: Choose a site');
    expect(picker.getAttribute('aria-busy')).toBe('false');
  });

  it.each<[string, SitePart[], string]>([
    ['/dashboard/domains/7', [], '/dashboard/domains/8'],
    ['/dashboard/domains/7/issues', [], '/dashboard/domains/8/issues'],
    ['/dashboard/domains/7/bots', ['bots'], '/dashboard/domains/8'],
  ])('on %s with hidden parts %j it opens %s', async (path, parts, target) => {
    hidden.parts = new Set(parts);
    await open(path);
    await openMenu('example.com');
    expect(link('No score example.org')?.getAttribute('href')).toBe(target);
  });

  it('asks to add a site after the menu has closed', async () => {
    await open('/dashboard/domains/7');
    await openMenu('example.com');
    const item = [...document.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes('Add a site'),
    );
    await click(item);
    await vi.waitFor(() => expect(addSite).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});

describe('an open report', () => {
  beforeEach(() => localStorage.setItem(LISTS_KEY, JSON.stringify({ sites: false, scans: false })));

  const report = (domainId: string | null) => ({ id: 'a', url: 'https://example.com/x', domainId });
  const cached = (domainId: string | null): [unknown[], unknown][] => [
    [['/api/report', 'a'], report(domainId)],
  ];

  it('belongs to its site, and the sidebar sends no request for it', async () => {
    await open('/dashboard/report/a', {}, cached('7'));
    expect(button('example.com')).toBeDefined();
    expect(link('Pages')?.getAttribute('aria-current')).toBe('page');
    expect(requestedPaths(requests).filter((p) => p.startsWith('/api/report/'))).toEqual([]);
  });

  it.each([[null], ['9']])(
    'with the site %s, which is not in the list, is a page scan',
    async (id) => {
      await open('/dashboard/report/a', {}, cached(id));
      expect(link('Page scans 12')?.getAttribute('aria-current')).toBe('page');
      expect(link('Overview')).toBeUndefined();
    },
  );

  // The sidebar can make the shared cache entry before the report page does.
  it('leaves the loader of the report page on both entries', async () => {
    await open('/dashboard/report/a', {
      '/api/report/a/status': { body: { status: 'complete' } },
      '/api/report/a': { body: report(null) },
    });
    for (const queryKey of [STATUS, REPORT]) {
      await act(async () => void (await client.getQueryCache().find({ queryKey })!.fetch()));
    }
    const paths = requestedPaths(requests).filter((p) => p.startsWith('/api/report/'));
    expect(paths).toEqual(['/api/report/a/status', '/api/report/a']);
  });

  const STATUS = ['/api/report/status', 'a'];
  const REPORT = ['/api/report', 'a'];
  const fail = (queryKey: string[]) =>
    client
      .fetchQuery({ queryKey, queryFn: () => Promise.reject(new Error('404')) })
      .catch(() => {});
  async function openFromSite() {
    await open('/dashboard/domains/7/pages');
    await act(async () => window.history.pushState({}, '', '/dashboard/report/a'));
  }

  it('keeps the menu of the site while a finished report loads', async () => {
    await openFromSite();
    expect(link('Pages')?.getAttribute('aria-current')).toBe('page');
    client.setQueryData(STATUS, { status: 'complete' });
    await settle();
    expect(link('Pages')?.getAttribute('aria-current')).toBe('page');
    client.setQueryData(REPORT, report(null));
    await settle();
    expect(link('Overview')).toBeUndefined();
  });

  it('names no site during a scan, and its own site after it', async () => {
    await openFromSite();
    client.setQueryData(STATUS, { status: 'processing' });
    await settle();
    expect(button('example.com')).toBeUndefined();
    expect(link('Page scans 12')?.getAttribute('aria-current')).toBe('page');
    client.setQueryData(STATUS, { status: 'complete' });
    client.setQueryData(REPORT, report('8'));
    await settle();
    expect(button('example.org')).toBeDefined();
  });

  it('names no site when the status does not load', async () => {
    await openFromSite();
    await fail(STATUS);
    await settle();
    expect(button('example.com')).toBeUndefined();
    expect(link('Page scans 12')?.getAttribute('aria-current')).toBe('page');
  });

  it('names no site when the report of a finished scan does not load', async () => {
    await openFromSite();
    client.setQueryData(STATUS, { status: 'complete' });
    await fail(REPORT);
    await settle();
    expect(button('example.com')).toBeUndefined();
  });
});

describe('the end of the sidebar', () => {
  it('shows the scans of today only for a plan with a daily limit', async () => {
    await open('/dashboard/scans', { '/api/usage': usage({ scansToday: 12, dailyCap: 30 }) });
    expect(pageText()).toContain('12 of 30 scans used today');
    cleanup();
    await open('/dashboard/scans');
    expect(pageText()).not.toContain('scans used today');
  });

  it('offers an upgrade to a free account only', async () => {
    const free = usage({ plan: 'free', scansToday: 1, dailyCap: 30 });
    await open('/dashboard/scans', { '/api/usage': free });
    expect(link('Upgrade')?.getAttribute('href')).toBe('/pricing');
    cleanup();
    await open('/dashboard/scans', { '/api/usage': usage({ scansToday: 1, dailyCap: 30 }) });
    expect(link('Upgrade')).toBeUndefined();
    cleanup();
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    await open('/dashboard/scans', { '/api/usage': free });
    expect(link('Upgrade')).toBeUndefined();
  });

  it('links the help, the guides and the support', async () => {
    await open('/dashboard/scans');
    await openMenu('Help and docs');
    const targets = () =>
      ['Help', 'API guide', 'MCP guide', 'Contact support'].map((n) =>
        link(n)?.getAttribute('href'),
      );
    expect(menuItems()).toEqual(['Help', 'API guide', 'MCP guide', 'Contact support']);
    expect(targets()).toEqual(['/help', '/docs/api', '/docs/mcp', '/support']);
    cleanup();
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    await open('/dashboard/scans');
    await openMenu('Help and docs');
    expect(targets()).toEqual([
      'https://genready.ai/help',
      '/docs/api',
      '/docs/mcp',
      'https://genready.ai/support',
    ]);
  });

  const accountLink = () => document.querySelector('[data-testid="sidebar-user-profile"]')!;

  it('names the person, the plan and the email address', async () => {
    await open('/dashboard/scans', { '/api/auth/user': user({ username: 'ada99' }) });
    expect(spoken(accountLink())).toBe('Account: ada99 Pro ada@example.com');
    cleanup();
    // An account without a username has a name.
    await open('/dashboard/scans');
    expect(spoken(accountLink())).toBe('Account: Ada Pro ada@example.com');
  });

  it('shows the plan of the account that a member works in, and none in a self-hosted copy', async () => {
    const account = { role: 'member', plan: 'agency10', off: false };
    await open('/dashboard/scans', { '/api/auth/user': user({ plan: 'free', account }) });
    expect(spoken(accountLink())).toContain('Agency');
    cleanup();
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    await open('/dashboard/scans');
    expect(spoken(accountLink())).toBe('Account: Ada ada@example.com');
  });

  it('opens the account, and the account menu ends with Sign out', async () => {
    await open('/dashboard/scans');
    expect(accountLink().getAttribute('href')).toBe('/profile');
    expect(button('Sign out')).toBeUndefined();
    cleanup();
    await open('/profile');
    const rows = [...document.querySelectorAll('nav li')].map((li) => li.textContent?.trim());
    expect(rows.slice(-1)).toEqual(['Sign out']);
    expect(rows).toContain('Profile');
  });
});

describe('every entry', () => {
  it.each([['/dashboard/domains/7'], ['/scheduled-scans'], ['/profile']])(
    'on %s has an icon',
    async (path) => {
      await open(path, { '/api/auth/user': user({ role: 'admin', plan: 'agency10' }) });
      const rows = [...document.querySelectorAll('nav li a')].filter((a) => !a.closest('li li'));
      expect(rows.length).toBeGreaterThan(1);
      for (const row of rows)
        expect(row.querySelector('svg'), row.textContent ?? '').not.toBeNull();
    },
  );
});
