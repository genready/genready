// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PageMeta } from '@shared/pageMeta';
import { buildDocument } from '../../../server/ssr/document';

const TOKEN = 'Zk3-_aB9xyz';
/** What the script itself would send: the full address. */
const own = () => ({ website: 'w', url: window.location.href, referrer: document.referrer });

let root: Root;
let sent: Record<string, unknown>[];
/** The data of the page_view events for our own table. */
let recorded: Record<string, unknown>[];
/** How often the page said that a person uses it. */
let active: number;

async function open(address: string) {
  window.history.replaceState(null, '', address);
  const { PageViews } = await import('./page-views');
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<PageViews />));
}
const go = (address: string) => act(async () => window.history.pushState(null, '', address));
const wait = () => act(async () => vi.advanceTimersByTime(1000));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  sent = [];
  recorded = [];
  active = 0;
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url === '/api/events' && body.event === 'page_view') recorded.push(body.data);
    if (url === '/api/events' && body.event === 'visitor_active') active += 1;
    return Promise.resolve(new Response(null, { status: 202 }));
  });
  vi.stubGlobal('umami', {
    track: (change: (payload: object) => Record<string, unknown>) => sent.push(change(own())),
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('page views', () => {
  it('sends no token, not in the address and not as the referrer of the next page', async () => {
    await open(`/reset-password?token=${TOKEN}`);
    await wait();
    await go(`/invite/${TOKEN}`);
    await wait();
    await go('/pricing?utm_source=mail');
    await wait();
    const origin = window.location.origin;
    expect(sent).toEqual([
      { website: 'w', url: `${origin}/reset-password`, referrer: '' },
      { website: 'w', url: `${origin}/invite/:token`, referrer: '/reset-password' },
      { website: 'w', url: `${origin}/pricing?utm_source=mail`, referrer: '/invite/:token' },
    ]);
  });

  it('sends no token of the page that a full page load came from', async () => {
    const { origin } = window.location;
    vi.spyOn(document, 'referrer', 'get').mockReturnValue(
      `${origin}/reset-password?token=${TOKEN}`,
    );
    await open('/auth/login');
    await wait();
    expect(sent).toEqual([
      { website: 'w', url: `${origin}/auth/login`, referrer: '/reset-password' },
    ]);
  });

  it('counts a page that only forwards as nothing', async () => {
    await open('/dashboard');
    await go('/auth/login?returnTo=/dashboard');
    await wait();
    expect(sent.map(({ url }) => url)).toEqual([`${window.location.origin}/auth/login`]);
  });

  it('counts one view when a counted page replaces its address', async () => {
    const { origin } = window.location;
    await open('/report/a');
    await wait();
    const { continuePageView } = await import('./page-views');
    await act(async () => {
      continuePageView();
      window.history.replaceState(null, '', '/dashboard/report/a');
    });
    await wait();
    expect(sent.map(({ url }) => url)).toEqual([`${origin}/report/:jobId`]);
    // The next page counts again.
    await go('/api-keys');
    await wait();
    expect(sent.map(({ url }) => url)).toEqual([`${origin}/report/:jobId`, `${origin}/api-keys`]);
  });

  it('counts the new address when the page forwards before it is counted', async () => {
    await open('/domains');
    const { continuePageView } = await import('./page-views');
    await act(async () => {
      continuePageView();
      window.history.replaceState(null, '', '/dashboard/domains');
    });
    await wait();
    expect(sent.map(({ url }) => url)).toEqual([`${window.location.origin}/dashboard/domains`]);
  });

  // The script is async: it can come after React starts.
  it('counts the page when the script comes late, and only once', async () => {
    const { umami } = window as unknown as { umami: unknown };
    vi.stubGlobal('umami', undefined);
    const script = document.createElement('script');
    script.dataset.websiteId = 'w';
    document.head.append(script);
    await open('/pricing');
    await wait();
    await go('/blog');
    await wait();
    expect(sent).toEqual([]);
    vi.stubGlobal('umami', umami);
    await act(async () => script.dispatchEvent(new Event('load')));
    script.remove();
    expect(sent.map(({ url }) => url)).toEqual([`${window.location.origin}/blog`]);
  });

  it('does nothing without the script', async () => {
    vi.stubGlobal('umami', undefined);
    await open('/pricing');
    await expect(wait()).resolves.not.toThrow();
  });
});

describe('page views in our own table', () => {
  it('has one for each page, with the route and the page before it', async () => {
    await open(`/reset-password?token=${TOKEN}`);
    await wait();
    await go(`/invite/${TOKEN}`);
    await wait();
    await go('/pricing?utm_source=mail');
    await wait();
    const { origin } = window.location;
    expect(recorded).toEqual([
      { path: '/reset-password' },
      { path: '/invite/:token', referrer: `${origin}/reset-password` },
      { path: '/pricing', referrer: `${origin}/invite/:token` },
    ]);
  });

  it('has the site that the visitor came from', async () => {
    vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://news.example/x?q=1');
    await open('/');
    await wait();
    expect(recorded).toEqual([{ path: '/', referrer: 'https://news.example/x' }]);
  });

  it('does not wait for the script of Umami', async () => {
    vi.stubGlobal('umami', undefined);
    await open('/pricing');
    await wait();
    await go('/blog');
    await wait();
    expect(recorded.map(({ path: page }) => page)).toEqual(['/pricing', '/blog']);
  });

  it('counts a page that only forwards as nothing', async () => {
    await open('/dashboard');
    await go('/auth/login?returnTo=/dashboard');
    await wait();
    expect(recorded.map(({ path: page }) => page)).toEqual(['/auth/login']);
  });

  it('has one for a page that replaces its address, and Umami too when its script is late', async () => {
    const { umami } = window as unknown as { umami: unknown };
    vi.stubGlobal('umami', undefined);
    const script = document.createElement('script');
    script.dataset.websiteId = 'w';
    document.head.append(script);
    await open('/report/a');
    await wait();
    const { continuePageView } = await import('./page-views');
    await act(async () => {
      continuePageView();
      window.history.replaceState(null, '', '/dashboard/report/a');
    });
    await wait();
    vi.stubGlobal('umami', umami);
    await act(async () => script.dispatchEvent(new Event('load')));
    script.remove();
    expect(recorded.map(({ path: page }) => page)).toEqual(['/report/:jobId']);
    expect(sent).toHaveLength(1);
  });
});

// Our own scripts and the scrapers open a page and do nothing on it.
describe('a visitor', () => {
  const does = (type: string) => window.dispatchEvent(new Event(type));

  it('counts from the first thing that a person does', async () => {
    await open('/pricing');
    await wait();
    expect(active).toBe(0);
    does('wheel');
    expect(active).toBe(1);
  });

  it.each(['wheel', 'touchmove', 'pointerdown', 'keydown'])('counts with %s', async (type) => {
    await open('/');
    does(type);
    expect(active).toBe(1);
  });

  // A script can scroll, and so does a link to a part of the page.
  it('does not count when only the page moves', async () => {
    await open('/pricing#faq');
    does('scroll');
    expect(active).toBe(0);
  });

  it('counts once, also on the next page', async () => {
    await open('/');
    does('wheel');
    does('keydown');
    await go('/pricing');
    does('pointerdown');
    expect(active).toBe(1);
  });

  it('counts again on the next day (UTC), because the visitor code is a new one', async () => {
    vi.setSystemTime(new Date('2027-01-08T23:59:00Z'));
    await open('/');
    does('wheel');
    vi.setSystemTime(new Date('2027-01-09T00:01:00Z'));
    does('wheel');
    does('wheel');
    expect(active).toBe(2);
  });
});

describe('an automated browser', () => {
  it('sends nothing to Umami, and our own table still gets the page', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Chrome', webdriver: true });
    await open('/pricing');
    await wait();
    expect(sent).toEqual([]);
    expect(recorded).toHaveLength(1);
  });
});

describe('the tag of the statistics script', () => {
  const tagOf = (html: string) => html.match(/<script[^>]*analytics\.hdrobots\.com[^>]*>/)?.[0];
  const shell = () =>
    tagOf(readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8'));

  // A browser runs "defer" scripts and our module in order. When the statistics
  // server did not answer, the app never started: no scan, no menu, no sign-in.
  it('never holds back our own code', () => {
    expect(shell()).toMatch(/<script async /);
    expect(shell()).not.toContain('defer');
  });

  // With auto-track the script sends the full address itself.
  it('lets only our own code send a page view', () => {
    expect(shell()).toContain('data-auto-track="false"');
    expect(shell()).toContain('data-exclude-search="true"');
    expect(shell()).toContain('data-exclude-hash="true"');
  });

  it('is the same in both documents', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SELF_HOSTED', undefined);
    const doc = buildDocument({
      appHtml: '',
      meta: {
        title: '',
        description: '',
        canonical: '',
        robots: '',
        ogType: '',
        ogUrl: '',
      } as PageMeta,
      dehydratedState: {},
      assetTags: '',
    });
    vi.unstubAllEnvs();
    expect(tagOf(doc)).toBe(shell());
  });
});
