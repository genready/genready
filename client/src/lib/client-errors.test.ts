import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { describeThrown, reportClientError, resetClientErrorReporting } from './client-errors';

const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));

beforeEach(() => {
  resetClientErrorReporting();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('window', { location: { pathname: '/dashboard' } });
  // Reporting is off in development builds; these tests cover production.
  vi.stubEnv('DEV', false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('reportClientError', () => {
  it('sends the error with the page path', () => {
    reportClientError('render', new TypeError('x is undefined'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/client-errors');
    expect(JSON.parse(String(init.body))).toMatchObject({
      kind: 'render',
      message: 'TypeError: x is undefined',
      path: '/dashboard',
    });
  });

  it('sends each message once and at most five per page', () => {
    reportClientError('error', 'same');
    reportClientError('error', 'same');
    for (let i = 0; i < 10; i++) reportClientError('error', `loop ${i}`);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('never throws when the send fails', () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    expect(() => reportClientError('unhandledrejection', 'boom')).not.toThrow();
  });
});

describe('describeThrown', () => {
  it('handles errors, strings and plain values', () => {
    expect(describeThrown(new RangeError('bad'))).toMatchObject({ message: 'RangeError: bad' });
    expect(describeThrown('plain')).toEqual({ message: 'plain' });
    expect(describeThrown({ code: 1 })).toEqual({ message: '{"code":1}' });
  });
});
