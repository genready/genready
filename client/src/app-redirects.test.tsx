// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { getQueryFn } from './lib/queryClient';
import {
  cleanup,
  ok,
  pageText,
  render,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from './components/search-console/test-utils';

// Only the addresses matter here. The pages that decide about an address are real.
vi.mock('@/components/app-sidebar/app-sidebar', () => ({ AppSidebar: () => <nav>SIDEBAR</nav> }));
vi.mock('@/pages/page-scans', () => ({ default: () => <p>PAGE SCANS</p> }));
vi.mock('@/pages/domains', () => ({ default: () => <p>SITES</p> }));
vi.mock('@/pages/site-analysis-progress', () => ({ default: () => <p>SITE SCAN</p> }));
vi.mock('@/pages/profile', () => ({ default: () => <p>PROFILE</p> }));
vi.mock('@/pages/scheduled-scans', () => ({ default: () => <p>SCHEDULES</p> }));
vi.mock('@/pages/api-keys', () => ({ default: () => <p>API KEYS</p> }));
vi.mock('@/pages/connected-apps', () => ({ default: () => <p>CONNECTED APPS</p> }));
vi.mock('@/ee/pages/team', () => ({ default: () => <p>TEAM</p> }));
vi.mock('@/ee/pages/clients', () => ({ default: () => <p>CLIENTS</p> }));

import App from './App';

const ADA: Reply = {
  body: { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'user', plan: 'pro1' },
};
const NOBODY: Reply = { status: 401, body: { message: 'Not signed in' } };

const site = (id: string, isOwner: boolean): Reply => ({
  body: {
    domain: {
      id,
      hostname: `site-${id}.example`,
      verificationStatus: 'verified',
      clientName: null,
      pausedAt: null,
    },
    isOwner,
    latestSiteAnalysis: null,
  },
});
const report = (id: string, isOwner?: boolean): Reply => ({
  body: { id, url: `https://${id}.example/`, status: 'processing', isOwner },
});
/** A scan from before the sign-in: only the session id of this browser shows whose it is. */
const SESSION = 'this-browser';
const ofThisBrowser = (init?: RequestInit) =>
  new Headers(init?.headers).get('x-session-id') === SESSION;
const DATA: Routes = {
  '/api/domains': { body: { domains: [] } },
  '/api/domains/7': site('7', true),
  '/api/domains/8': site('8', false),
  '/api/report/a/status': report('a', true),
  '/api/report/b/status': report('b', false),
  '/api/report/old/status': report('old'),
  '/api/usage': ok({}),
};

const address = () => window.location.pathname + window.location.search + window.location.hash;
let replaced: ReturnType<typeof vi.spyOn>;
let client: QueryClient;

async function open(path: string, user: Reply = ADA, routes: Routes = {}) {
  window.history.pushState({}, '', path);
  const answer = stubFetch({ ...DATA, '/api/auth/user': user, ...routes });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === '/api/report/mine/status'
      ? Response.json(report('mine', user !== NOBODY && ofThisBrowser(init)).body)
      : answer(input, init),
  );
  replaced = vi.spyOn(window.history, 'replaceState');
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, queryFn: getQueryFn({ on401: 'throw' }) },
    },
  });
  await render(<App queryClient={client} />);
}
const shows = (text: string) =>
  vi.waitFor(
    async () => {
      await settle();
      expect(pageText()).toContain(text);
    },
    { timeout: 20_000 },
  );

beforeEach(() => {
  localStorage.setItem('analysis_session_id', SESSION);
  vi.stubGlobal('scrollTo', () => {});
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('an address that has moved', () => {
  it.each([
    ['/domains?gsc=connected&linked=1', '/dashboard/domains?gsc=connected&linked=1', 'SITES'],
    ['/domains/7/analyze?sa=9', '/dashboard/domains/7/analyze?sa=9', 'SITE SCAN'],
    ['/domains/7', '/dashboard/domains/7', 'site-7.example'],
    [
      '/domains/7?q=a%2520b#issues-heading',
      '/dashboard/domains/7?q=a%2520b#issues-heading',
      'site-7.example',
    ],
    ['/report/a?tab=fixes', '/dashboard/report/a?tab=fixes', 'SIDEBAR'],
    ['/report/mine', '/dashboard/report/mine', 'SIDEBAR'],
    ['/dashboard/report/b', '/report/b', 'Scanning your page'],
    ['/dashboard/domains/8/issues?x=1', '/domains/8?x=1', 'site-8.example'],
    ['/dashboard?ref=mail#top', '/dashboard/scans?ref=mail#top', 'PAGE SCANS'],
  ])(
    '%s opens %s and replaces the entry in the history',
    async (from, to, text) => {
      const entries = window.history.length;
      await open(from);
      await shows(text);
      expect(address()).toBe(to);
      expect(window.history.length).toBe(Math.min(entries + 1, 50));
      expect(replaced).toHaveBeenCalledTimes(1);
    },
    30_000,
  );
});

describe('an address that stays', () => {
  it.each([
    ['/domains/8', ADA, 'site-8.example'],
    ['/domains/8', NOBODY, 'site-8.example'],
    ['/report/b', ADA, 'Scanning your page'],
    // The server did not say whose report it is, for example during a deploy.
    ['/report/old', ADA, 'Scanning your page'],
    ['/dashboard/report/old', ADA, 'Scanning your page'],
    ['/dashboard/report/mine', ADA, 'Scanning your page'],
    ['/report/mine', NOBODY, 'Scanning your page'],
    // The answer came before the person signed out.
    ['/report/a', NOBODY, 'Scanning your page'],
    ['/dashboard/scans', ADA, 'PAGE SCANS'],
    ['/dashboard/domains', ADA, 'SITES'],
    ['/dashboard/domains/7/issues?x=1', ADA, 'Issues and fixes'],
    ['/dashboard/domains/7/analyze?sa=9', ADA, 'SITE SCAN'],
    ['/profile', ADA, 'PROFILE'],
    ['/profile/billing?checkout=success', ADA, 'PROFILE'],
    ['/settings/team', ADA, 'TEAM'],
    ['/clients', ADA, 'CLIENTS'],
    ['/scheduled-scans', ADA, 'SCHEDULES'],
    ['/api-keys', ADA, 'API KEYS'],
    ['/connected-apps', ADA, 'CONNECTED APPS'],
  ])(
    '%s',
    async (path, user, text) => {
      await open(path, user);
      await shows(text);
      expect(address()).toBe(path);
      expect(replaced).not.toHaveBeenCalled();
    },
    30_000,
  );

  it('waits with the report until it is known whose it is', async () => {
    await open('/dashboard/report/b', ADA, { '/api/report/b/status': { status: 500, body: {} } });
    await shows('SIDEBAR');
    expect(address()).toBe('/dashboard/report/b');
    expect(pageText()).not.toContain('Scanning your page');
  }, 30_000);
});

describe('an address without a page', () => {
  it.each(['/dashboard/domains/7/nope', '/dashboard/nope', '/profile/billing/more'])(
    '%s shows the not-found view in the layout',
    async (path) => {
      await open(path);
      await shows('Page not found');
      expect(pageText()).toContain('SIDEBAR');
      expect(document.querySelectorAll('main')).toHaveLength(1);
      expect(address()).toBe(path);
    },
    30_000,
  );
});

describe('the layout', () => {
  it('stays mounted from one app page to the next', async () => {
    await open('/dashboard/domains');
    await shows('SITES');
    const sidebar = document.querySelector('nav');
    expect(sidebar).not.toBeNull();
    await act(async () => window.history.pushState({}, '', '/api-keys'));
    await shows('API KEYS');
    expect(document.querySelector('nav')).toBe(sidebar);
  }, 30_000);
});

describe('signed out', () => {
  it.each([
    ['/dashboard/domains/7/issues?x=1', '/dashboard/domains/7/issues?x=1'],
    ['/domains?gsc=connected&linked=1', '/dashboard/domains?gsc=connected&linked=1'],
    ['/domains/7/analyze?sa=9', '/dashboard/domains/7/analyze?sa=9'],
    ['/clients#client-c1', '/clients#client-c1'],
  ])(
    '%s asks for the sign-in and comes back to %s',
    async (from, back) => {
      const replace = vi.fn();
      // jsdom cannot open another page, so only that one call is a stub.
      const { location } = window;
      vi.stubGlobal('location', {
        get pathname() {
          return location.pathname;
        },
        get search() {
          return location.search;
        },
        get hash() {
          return location.hash;
        },
        href: location.href,
        origin: location.origin,
        host: location.host,
        replace,
      });
      await open(from, NOBODY);
      await vi.waitFor(
        async () => {
          await settle();
          expect(replace).toHaveBeenCalled();
        },
        { timeout: 20_000 },
      );
      expect(replace).toHaveBeenLastCalledWith(`/auth/login?returnTo=${encodeURIComponent(back)}`);
      expect(pageText()).not.toContain('SIDEBAR');
    },
    30_000,
  );
});
