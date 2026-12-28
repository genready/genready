import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  hostnames: [] as string[],
  error: null as Error | null,
  reads: 0,
}));

vi.mock('../db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: async () => {
          state.reads++;
          if (state.error) throw state.error;
          // Added, and not verified: that is enough.
          return state.hostnames.map((hostname) => ({
            hostname,
            verificationStatus: 'unverified',
          }));
        },
      }),
    }),
  },
}));

import { areOnOwnSites } from './ownSites';

beforeEach(() => {
  Object.assign(state, { hostnames: ['example.com'], error: null, reads: 0 });
});

describe('areOnOwnSites', () => {
  it.each([
    ['the host itself', 'https://example.com/page'],
    ['the www host', 'https://www.example.com/page'],
    ['another case, port and protocol', 'http://WWW.Example.com:8080/'],
  ])('is true for a page on a site that the user added: %s', async (_, url) => {
    expect(await areOnOwnSites('user-1', [url])).toBe(true);
  });

  it.each([
    ['another site', 'https://example.org/'],
    // The product counts a subdomain as a site of its own (normalizeHostname).
    ['a subdomain', 'https://blog.example.com/'],
    ['a host that only ends the same', 'https://notexample.com/'],
    ['an address without a site name', 'http://127.0.0.1/'],
    ['no address', 'not a url'],
  ])('is false for %s', async (_, url) => {
    expect(await areOnOwnSites('user-1', [url])).toBe(false);
  });

  it('does not count the domain above a subdomain that the user added', async () => {
    state.hostnames = ['blog.example.com'];
    expect(await areOnOwnSites('user-1', ['https://blog.example.com/'])).toBe(true);
    expect(await areOnOwnSites('user-1', ['https://example.com/'])).toBe(false);
  });

  it('needs every address on an added site, with one read of the sites', async () => {
    const urls = ['https://example.com/go', 'https://shop.test/'];
    expect(await areOnOwnSites('user-1', urls)).toBe(false);
    state.hostnames = ['example.com', 'shop.test'];
    expect(await areOnOwnSites('user-1', urls)).toBe(true);
    expect(state.reads).toBe(2);
  });

  it.each([null, undefined, ''])('is false without a user (%s), and reads nothing', async (id) => {
    expect(await areOnOwnSites(id, ['https://example.com/'])).toBe(false);
    expect(state.reads).toBe(0);
  });

  it('is false without an address', async () => {
    expect(await areOnOwnSites('user-1', [])).toBe(false);
  });

  it('is false when the database does not answer', async () => {
    state.error = new Error('connection lost');
    expect(await areOnOwnSites('user-1', ['https://example.com/'])).toBe(false);
  });
});
