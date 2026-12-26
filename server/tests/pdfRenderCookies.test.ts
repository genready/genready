import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedBranding } from '../utils/pdfBranding';

const h = vi.hoisted(() => ({
  addCookies: vi.fn(),
  goto: vi.fn(),
  getBrowser: vi.fn(),
}));

vi.mock('../services/browserRenderer', () => ({ getBrowser: h.getBrowser }));
vi.mock('../utils/pdfCache', () => ({
  readCachedPdf: vi.fn(async () => null),
  writeCachedPdf: vi.fn(async () => undefined),
}));

import { cookiesFor, renderPdf } from '../services/pdfRender';

const branding = {
  variant: 'whitelabel',
  headerLabel: 'H',
  footerLabel: 'F',
} as unknown as ResolvedBranding;

beforeEach(() => {
  vi.stubEnv('HOST', undefined);
  vi.stubEnv('PORT', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('cookiesFor', () => {
  it('gives the login cookie the path / and an extra cookie its own path', () => {
    const cookies = cookiesFor({
      authToken: 'session-value',
      extraCookies: [
        { name: 'client-report-token', value: 'print-value', path: '/api/ee/print/client-report/' },
        { name: 'other', value: 'x' },
      ],
    });
    const byName = Object.fromEntries(cookies.map((c) => [c.name, c]));
    expect(byName['auth-token']).toMatchObject({ value: 'session-value', path: '/' });
    expect(byName['client-report-token']).toMatchObject({
      value: 'print-value',
      path: '/api/ee/print/client-report/',
    });
    expect(byName.other.path).toBe('/');
    for (const c of cookies) {
      expect(c).toMatchObject({ domain: '127.0.0.1', httpOnly: true, sameSite: 'Lax' });
    }
  });

  it('is empty without a token', () => {
    expect(cookiesFor({})).toEqual([]);
  });
});

describe('renderPdf cookies and timeout', () => {
  beforeEach(() => {
    for (const mock of Object.values(h)) mock.mockReset();
    const page = {
      context: () => ({ addCookies: h.addCookies }),
      setViewportSize: vi.fn(),
      goto: h.goto,
      waitForSelector: vi.fn(),
      pdf: vi.fn(async () => Buffer.from('%PDF')),
      close: vi.fn(),
    };
    h.getBrowser.mockResolvedValue({ newPage: async () => page });
  });

  const options = {
    printPath: '/print/client-report/x',
    branding,
    cache: { kind: 'client' as const, id: 'c-v', userId: 'u' },
    documentDomain: 'Acme',
    documentDate: 'December 23, 2026',
  };

  it('sets the cookies on the page with their paths, and never puts a value in the URL', async () => {
    await renderPdf({
      ...options,
      authToken: 'session-value',
      extraCookies: [
        { name: 'client-report-token', value: 'print-value', path: '/api/ee/print/x/' },
      ],
    });
    const set = h.addCookies.mock.calls[0][0] as {
      name: string;
      path: string;
      httpOnly: boolean;
    }[];
    expect(set.map((c) => [c.name, c.path])).toEqual([
      ['auth-token', '/'],
      ['client-report-token', '/api/ee/print/x/'],
    ]);
    expect(set.every((c) => c.httpOnly)).toBe(true);
    expect(String(h.goto.mock.calls[0][0])).not.toContain('print-value');
    expect(String(h.goto.mock.calls[0][0])).not.toContain('session-value');
  });

  // The browser sends a cookie only to the host it was set for.
  it.each([
    ['', '127.0.0.1'],
    ['0.0.0.0', '127.0.0.1'],
    ['::1', 'localhost'],
  ])('opens this server for HOST=%j at %s, with the cookies for it', async (host, own) => {
    vi.stubEnv('HOST', host);
    await renderPdf({ ...options, authToken: 'session-value' });
    expect(h.goto.mock.calls[0][0]).toBe(`http://${own}:5000/print/client-report/x`);
    expect(h.addCookies.mock.calls[0][0]).toMatchObject([{ domain: own }]);
  });

  it('adds no cookie when there is none, and waits 25 s for the page unless told otherwise', async () => {
    await renderPdf(options);
    expect(h.addCookies).not.toHaveBeenCalled();
    expect(h.goto.mock.calls[0][1]).toMatchObject({ timeout: 25000 });
    await renderPdf({ ...options, gotoTimeoutMs: 40_000 });
    expect(h.goto.mock.calls[1][1]).toMatchObject({ timeout: 40_000 });
  });
});
