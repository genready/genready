import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getIpLists,
  getIpPrefixes,
  getStaleLists,
  parsePrefixes,
  resetIpLists,
  IP_LIST_URLS,
} from './ipLists';
import snapshot from './ipListSnapshot.json';
import type { IpListId } from '@shared/aiBots';

const logged: unknown[][] = [];
vi.mock('../../utils/logger', () => {
  const log = {
    warn: (...a: unknown[]) => logged.push(a),
    info: (...a: unknown[]) => logged.push(a),
    error: (...a: unknown[]) => logged.push(a),
  };
  return { createLogger: () => log, logger: log };
});

const IDS = Object.keys(IP_LIST_URLS) as IpListId[];
const day1 = new Date('2026-12-23T10:00:00Z');
const sameDay = new Date('2026-12-23T23:59:00Z');
const day2 = new Date('2026-12-24T00:01:00Z');

function file(...prefixes: object[]): Response {
  return new Response(JSON.stringify({ prefixes }), { status: 200 });
}

/** The fetch mock answers per URL; a missing entry is a failed download. */
function mockFetch(answers: Partial<Record<IpListId, () => Response | Promise<Response>>>) {
  const byUrl = new Map(IDS.map((id) => [IP_LIST_URLS[id], answers[id]]));
  const fn = vi.fn(async (url: string | URL | Request) => {
    const answer = byUrl.get(String(url));
    if (!answer) throw new Error('network down');
    return answer();
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('parsePrefixes', () => {
  it('reads IPv4 and IPv6 prefixes and skips an entry with neither', () => {
    expect(
      parsePrefixes({
        prefixes: [
          { ipv4Prefix: '192.0.2.0/24' },
          { ipv6Prefix: '2001:db8::/32' },
          { other: 'x' },
          { ipv4Prefix: 'not-an-ip' },
          { ipv4Prefix: '192.0.2.0/33' },
        ],
      }),
    ).toEqual(['192.0.2.0/24', '2001:db8::/32']);
  });

  it('refuses the complete file when one prefix is wider than /12 (IPv4) or /24 (IPv6)', () => {
    const good = [{ ipv4Prefix: '10.0.0.0/12' }, { ipv6Prefix: '2001:d00::/24' }];
    expect(parsePrefixes({ prefixes: good })).toEqual(['10.0.0.0/12', '2001:d00::/24']);
    const wide = ['0.0.0.0/0', '10.0.0.0/7', '10.0.0.0/11'].map((ipv4Prefix) => ({ ipv4Prefix }));
    const wide6 = ['::/0', '2000::/3', '2001:c00::/23'].map((ipv6Prefix) => ({ ipv6Prefix }));
    for (const entry of [...wide, ...wide6]) {
      expect(() => parsePrefixes({ prefixes: [...good, entry] }), JSON.stringify(entry)).toThrow(
        'prefix too wide',
      );
    }
  });

  it('refuses an IPv6 prefix that stands for IPv4 addresses', () => {
    // A BlockList matches every IPv4 address against these.
    for (const ipv6Prefix of ['::/16', '::ffff:0:0/96', '::ffff:0.0.0.0/96', '0:0::/32']) {
      expect(() => parsePrefixes({ prefixes: [{ ipv6Prefix }] }), ipv6Prefix).toThrow();
    }
  });

  it('throws when the file holds no valid prefix', () => {
    expect(() => parsePrefixes({})).toThrow();
    expect(() => parsePrefixes({ prefixes: [] })).toThrow();
    expect(() => parsePrefixes({ prefixes: [{ other: 'x' }] })).toThrow();
    expect(() => parsePrefixes('<html>Not found</html>')).toThrow();
    expect(() => parsePrefixes(null)).toThrow();
  });
});

describe('snapshot', () => {
  it('holds prefixes for every list', () => {
    for (const id of IDS) {
      const prefixes = (snapshot as Record<string, string[]>)[id];
      expect(prefixes?.length, id).toBeGreaterThan(0);
      // Each one passes: none is broken or too wide.
      expect(
        parsePrefixes({
          prefixes: prefixes.map((p) => (p.includes(':') ? { ipv6Prefix: p } : { ipv4Prefix: p })),
        }),
        id,
      ).toEqual(prefixes);
    }
  });
});

describe('getIpLists', () => {
  beforeEach(() => resetIpLists());
  afterEach(() => vi.unstubAllGlobals());

  const gptOnly = {
    gptbot: () => file({ ipv4Prefix: '192.0.2.0/24' }, { ipv6Prefix: '2001:db8::/32' }),
  };

  it('answers true for an IPv4 and an IPv6 address in a prefix', async () => {
    mockFetch(gptOnly);
    const lists = await getIpLists(day1);
    expect(lists.has('gptbot', '192.0.2.77')).toBe(true);
    expect(lists.has('gptbot', '2001:db8::1')).toBe(true);
    expect(lists.has('gptbot', '198.51.100.1')).toBe(false);
    expect(lists.has('gptbot', '2001:db9::1')).toBe(false);
  });

  it('gives the prefixes of every list, and the snapshot for a list that fails', async () => {
    mockFetch(gptOnly);
    const all = await getIpPrefixes(day1);
    expect(Object.keys(all).sort()).toEqual([...IDS].sort());
    expect(all.gptbot).toEqual(['192.0.2.0/24', '2001:db8::/32']);
    expect(all.bingbot).toEqual((snapshot as Record<string, string[]>).bingbot);
  });

  it('names the lists that did not load on the day of the call', async () => {
    mockFetch({ ...gptOnly, ccbot: () => file({ ipv4Prefix: '203.0.113.0/24' }) });
    const stale = await getStaleLists(day1);
    expect(stale).toEqual(IDS.filter((id) => id !== 'gptbot' && id !== 'ccbot'));
    // The next day the two live lists are due again, and the download now fails.
    mockFetch({});
    expect(await getStaleLists(day2)).toEqual(IDS);
  });

  it('names no list when every download worked', async () => {
    mockFetch(
      Object.fromEntries(IDS.map((id) => [id, () => file({ ipv4Prefix: '203.0.113.0/24' })])),
    );
    expect(await getStaleLists(day1)).toEqual([]);
  });

  it('writes a prefix without a length as a single address, in full form', async () => {
    mockFetch({ amazonbot: () => file({ ipv4Prefix: '203.0.113.9' }) });
    const all = await getIpPrefixes(day1);
    expect(all.amazonbot).toEqual(['203.0.113.9/32']);
  });

  it('never gives a prefix that the matcher refuses', async () => {
    // Only the snapshot is read here: it could hold an old entry that is now refused.
    mockFetch({});
    const all = await getIpPrefixes(day1);
    for (const id of IDS) {
      expect(all[id].length, id).toBeGreaterThan(0);
      for (const prefix of all[id]) {
        expect(
          parsePrefixes({
            prefixes: [prefix.includes(':') ? { ipv6Prefix: prefix } : { ipv4Prefix: prefix }],
          }),
          prefix,
        ).toEqual([prefix]);
      }
    }
  });

  it('answers per list', async () => {
    mockFetch({ ...gptOnly, ccbot: () => file({ ipv4Prefix: '203.0.113.0/24' }) });
    const lists = await getIpLists(day1);
    expect(lists.has('ccbot', '192.0.2.77')).toBe(false);
    expect(lists.has('ccbot', '203.0.113.9')).toBe(true);
  });

  it('matches an IPv4-mapped IPv6 address against the IPv4 list', async () => {
    mockFetch(gptOnly);
    const lists = await getIpLists(day1);
    expect(lists.has('gptbot', '::ffff:192.0.2.1')).toBe(true);
    expect(lists.has('gptbot', '::FFFF:192.0.2.1')).toBe(true);
    expect(lists.has('gptbot', '::ffff:198.51.100.1')).toBe(false);
  });

  it('gives false for an invalid IP string and never throws', async () => {
    mockFetch(gptOnly);
    const lists = await getIpLists(day1);
    for (const bad of ['', 'abc', '999.1.1.1', '192.0.2.1/24', '::ffff:999.1.1.1', ' 192.0.2.1 x'])
      expect(lists.has('gptbot', bad), bad).toBe(false);
    expect(lists.has('nope' as IpListId, '192.0.2.1')).toBe(false);
  });

  it('keeps the snapshot for a list that fails, and the others stay live', async () => {
    mockFetch(gptOnly);
    const lists = await getIpLists(day1);
    const snap = (snapshot as Record<string, string[]>).bingbot[0];
    const ip = snap.split('/')[0];
    expect(lists.has('bingbot', ip)).toBe(true);
    expect(lists.has('gptbot', '192.0.2.1')).toBe(true);
  });

  it('keeps the last good list after a 500, a failed download and a file with no prefix', async () => {
    mockFetch(gptOnly);
    await getIpLists(day1);
    const bads = [
      () => new Response('oops', { status: 500 }),
      () => new Response('<html>moved</html>', { status: 200 }),
      () => new Response(JSON.stringify({ prefixes: [] }), { status: 200 }),
      () => file({ ipv4Prefix: '0.0.0.0/0' }, { ipv6Prefix: '::/0' }),
      () => file({ ipv4Prefix: '203.0.113.0/24' }, { ipv4Prefix: '198.0.0.0/11' }),
      () => {
        throw new Error('network down');
      },
    ];
    for (const [i, bad] of bads.entries()) {
      mockFetch({ gptbot: bad });
      const lists = await getIpLists(new Date(day2.getTime() + i * 86_400_000));
      expect(lists.has('gptbot', '192.0.2.1')).toBe(true);
      expect(lists.has('gptbot', '198.51.100.1')).toBe(false);
    }
  });

  it('makes no request on a second call on the same UTC day', async () => {
    const fetchMock = mockFetch(
      Object.fromEntries(IDS.map((id) => [id, () => file({ ipv4Prefix: '192.0.2.0/24' })])),
    );
    await getIpLists(day1);
    expect(fetchMock).toHaveBeenCalledTimes(IDS.length);
    await getIpLists(sameDay);
    expect(fetchMock).toHaveBeenCalledTimes(IDS.length);
    await getIpLists(day2);
    expect(fetchMock).toHaveBeenCalledTimes(IDS.length * 2);
  });

  it('downloads once for two calls at the same time', async () => {
    const fetchMock = mockFetch(
      Object.fromEntries(IDS.map((id) => [id, () => file({ ipv4Prefix: '192.0.2.0/24' })])),
    );
    const [a, b] = await Promise.all([getIpLists(day1), getIpLists(day1)]);
    expect(fetchMock).toHaveBeenCalledTimes(IDS.length);
    expect(a.has('gptbot', '192.0.2.1')).toBe(true);
    expect(b.has('gptbot', '192.0.2.1')).toBe(true);
  });

  it('retries a failed list after an hour, not before', async () => {
    const fetchMock = mockFetch({});
    await getIpLists(day1);
    expect(fetchMock).toHaveBeenCalledTimes(IDS.length);
    await getIpLists(new Date(day1.getTime() + 30 * 60_000));
    expect(fetchMock).toHaveBeenCalledTimes(IDS.length);
    await getIpLists(new Date(day1.getTime() + 61 * 60_000));
    expect(fetchMock).toHaveBeenCalledTimes(IDS.length * 2);
  });

  it('does not download again the lists that loaded when only one failed', async () => {
    const ok = () => file({ ipv4Prefix: '192.0.2.0/24' });
    const answers = Object.fromEntries(IDS.filter((id) => id !== 'bingbot').map((id) => [id, ok]));
    const fetchMock = mockFetch(answers);
    await getIpLists(day1);
    fetchMock.mockClear();
    await getIpLists(new Date(day1.getTime() + 2 * 3_600_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(IP_LIST_URLS.bingbot);
  });

  it('lists the four operators that were added', () => {
    for (const id of ['duckassistbot', 'mistralai-user', 'applebot', 'amazonbot'] as const)
      expect(IDS).toContain(id);
  });

  it('logs the list and the reason when a range is too wide, without the range', async () => {
    logged.length = 0;
    mockFetch({ gptbot: () => file({ ipv4Prefix: '198.0.0.0/11' }) });
    await getIpLists(day1);
    expect(logged).toContainEqual([
      { list: 'gptbot', error: 'prefix too wide' },
      'ip list download failed',
    ]);
    expect(JSON.stringify(logged)).not.toContain('198.0.0.0');
  });

  it('never puts an IP address in a log line', async () => {
    logged.length = 0;
    mockFetch({ gptbot: () => new Response('203.0.113.55 oops', { status: 200 }) });
    await getIpLists(day1);
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain('203.0.113.55');
    expect(JSON.stringify(logged)).toContain('gptbot');
  });
});
