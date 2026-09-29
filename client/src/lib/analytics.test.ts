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
