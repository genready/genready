import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  describeThrown,
  reportClientError,
  reportRecoverableError,
  resetClientErrorReporting,
} from './client-errors';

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

  it.each([
    [{ webdriver: true }, true],
    [{ webdriver: false }, undefined],
    [undefined, undefined],
  ])('says when software controls the browser: %j', (navigator, automated) => {
    vi.stubGlobal('navigator', navigator);
    reportClientError('error', 'boom');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).automated).toBe(automated);
  });

  it.each([
    ['https://genready.ai/assets/index-ToZmmjCi.js', 'index-ToZmmjCi.js'],
    [undefined, undefined],
  ])('names the script of the page, which shows an old tab: %s', (src, entry) => {
    const querySelector = vi.fn(() => (src ? { src } : null));
    vi.stubGlobal('document', { querySelector });
    reportClientError('error', 'boom');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).entry).toBe(entry);
    expect(querySelector).toHaveBeenCalledWith('script[type="module"][src*="/assets/index-"]');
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

describe('reportClientError and invite links', () => {
  const token = 'Zk3-_aB9Zk3-_aB9Zk3-_aB9Zk3-_aB9Zk3-_aB9xyz';

  it('never sends the invite token in the path, the message or the stack', () => {
    vi.stubGlobal('window', { location: { pathname: `/invite/${token}` } });
    const error = new Error(
      `GET /api/ee/invites/${token} failed at https://genready.ai/invite/${token}`,
    );
    error.stack = `Error\n    at load (https://genready.ai/invite/${token}:1:2)`;
    reportClientError('error', error);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = String(init.body);
    expect(body).not.toContain(token);
    expect(JSON.parse(body).path).toBe('/invite/:token');
  });
});

describe('reportRecoverableError', () => {
  it('sends a hydration error with the component stack first', () => {
    const error = new Error('Minified React error #418');
    error.stack = 'Error: Minified React error #418\n    at react-dom.js:1:2';
    reportRecoverableError(error, {
      componentStack: '\n    at h1\n    at main\n    at Ab (page.js:3:4)',
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ kind: 'hydration', message: 'Error: Minified React error #418' });
    expect(body.stack.startsWith('Component stack:\n    at h1\n    at main')).toBe(true);
    expect(body.stack).toContain('at react-dom.js:1:2');
  });

  it('sends the error alone when React gives no component stack', () => {
    reportRecoverableError(new Error('Minified React error #423'), { componentStack: null });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).stack).not.toContain('Component stack');
  });
});

describe('describeThrown', () => {
  it('handles errors, strings and plain values', () => {
    expect(describeThrown(new RangeError('bad'))).toMatchObject({ message: 'RangeError: bad' });
    expect(describeThrown('plain')).toEqual({ message: 'plain' });
    expect(describeThrown({ code: 1 })).toEqual({ message: '{"code":1}' });
  });
});
