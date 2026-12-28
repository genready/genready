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

import { readOwnSites } from './ownSites';

beforeEach(() => {
  Object.assign(state, { hostnames: ['example.com'], error: null, reads: 0 });
});

const isOwn = async (url: string) => (await readOwnSites('user-1'))?.(url);

describe('readOwnSites', () => {
  it.each([
    ['the host itself', 'https://example.com/page'],
    ['the www host', 'https://www.example.com/page'],
    ['another case, port and protocol', 'http://WWW.Example.com:8080/'],
  ])('says yes for a page on a site that the user added: %s', async (_, url) => {
    expect(await isOwn(url)).toBe(true);
  });

  it.each([
    ['another site', 'https://example.org/'],
    // The product counts a subdomain as a site of its own (normalizeHostname).
    ['a subdomain', 'https://blog.example.com/'],
    ['a host that only ends the same', 'https://notexample.com/'],
    ['an address without a site name', 'http://127.0.0.1/'],
    ['no address', 'not a url'],
  ])('says no for %s', async (_, url) => {
    expect(await isOwn(url)).toBe(false);
  });

  it('does not count the domain above a subdomain that the user added', async () => {
    state.hostnames = ['blog.example.com'];
    expect(await isOwn('https://blog.example.com/')).toBe(true);
    expect(await isOwn('https://example.com/')).toBe(false);
  });

  it('answers for many addresses with one read', async () => {
    const check = await readOwnSites('user-1');
    expect(['https://example.com/', 'https://shop.test/'].map((url) => check?.(url))).toEqual([
      true,
      false,
    ]);
    expect(state.reads).toBe(1);
  });

  it.each([null, undefined, ''])('says no without a user (%s), and reads nothing', async (id) => {
    expect((await readOwnSites(id))?.('https://example.com/')).toBe(false);
    expect(state.reads).toBe(0);
  });

  it('gives null when the database does not answer: that is not a no', async () => {
    state.error = new Error('connection lost');
    expect(await readOwnSites('user-1')).toBeNull();
  });
});
