import { afterEach, describe, expect, it, vi } from 'vitest';

/** The time limit of the vendor request. The rules of the list are tested in server/routes/aiVisibility.test.ts. */
vi.mock('../../db', () => ({ pool: { query: vi.fn() }, db: {} }));

import { readCountries } from './countries';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('readCountries', () => {
  it('gives up on the vendor long before the server ends the request, and tries again later', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const limits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      limits.push(ms);
      return ms <= 10_000 ? AbortSignal.abort() : new AbortController().signal;
    });
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      init.signal?.throwIfAborted();
      throw new Error('the request has no short time limit');
    });
    expect(await readCountries()).toBeNull();
    expect(limits).toContain(10_000);
    expect(logged).toHaveBeenCalledWith('[ai-tracking] the country list was not read: unavailable');

    vi.stubGlobal('fetch', async () => Response.json(['US', 'BG']));
    expect(await readCountries()).toEqual(['BG', 'US']);
  });
});
