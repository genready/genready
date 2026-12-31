import { describe, it, expect, vi, afterEach } from 'vitest';
import { trackEvent } from './analytics';

// GenReady has no cookie banner. That is only lawful while the analytics
// beacon reads nothing from the visitor's device, so it must never attach the
// localStorage session id the app uses for anonymous report ownership.

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('trackEvent', () => {
  it('posts the event without any browser-stored identifier', () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    const getItem = vi.fn(() => 'stored-session-id');
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('localStorage', { getItem, setItem: vi.fn() });

    trackEvent('help_search', { query: 'robots', results: 3 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/events');
    const headers = init.headers as Record<string, string>;
    expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain('x-session-id');
    expect(JSON.stringify(init)).not.toContain('stored-session-id');
    expect(getItem).not.toHaveBeenCalled();
  });
});

// Campaign tags come from the address the visitor followed, never from
// storage, so attribution stays outside the ePrivacy consent rule.
describe('trackEvent campaign tags', () => {
  function postedBody(search: string) {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', { location: { search } });
    trackEvent('page_view', { path: '/' });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    return JSON.parse(init.body as string);
  }

  it('sends the utm tags of the current address', () => {
    const body = postedBody(
      '?utm_source=reddit&utm_medium=comment&utm_campaign=audit-thread&ref=x',
    );
    expect(body.utm).toEqual({
      utm_source: 'reddit',
      utm_medium: 'comment',
      utm_campaign: 'audit-thread',
    });
  });

  it('sends no utm field when the address has no tags', () => {
    expect(postedBody('?gclid=1')).not.toHaveProperty('utm');
  });

  it('sends a ref value as the source', () => {
    expect(postedBody('?ref=producthunt').utm).toEqual({
      utm_source: 'producthunt',
      utm_medium: 'referral',
    });
  });
});

describe('an automated browser', () => {
  function postedBody(navigator: unknown) {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', navigator);
    trackEvent('page_view', { path: '/' });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    return JSON.parse(init.body as string);
  }

  it('says so in the event', () => {
    expect(postedBody({ webdriver: true }).automated).toBe(true);
  });

  it.each([[{ webdriver: false }], [{}], [undefined]])(
    'adds nothing for a normal browser: %j',
    (navigator) => {
      expect(postedBody(navigator)).not.toHaveProperty('automated');
    },
  );
});

// These lines are checked by `npm run check:tests`, not when the test runs.
describe('the names of the events', () => {
  it('are only those of the catalog', () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 202 })));
    // @ts-expect-error The page view of /pricing says the same.
    trackEvent('pricing_viewed');
    // @ts-expect-error The server counts a started scan.
    trackEvent('scan_started');
  });
});
