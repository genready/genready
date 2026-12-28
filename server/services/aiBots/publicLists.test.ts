import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AI_BOT_CATALOG } from '@shared/aiBots';
import { IP_LIST_URLS, resetIpLists } from './ipLists';
import snapshot from './ipListSnapshot.json';
import { buildPublicLists, parseCloudflareLines, type PublicBotLists } from './publicLists';

const log = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('../../utils/logger', () => ({ createLogger: () => log, logger: log }));

const now = new Date('2026-12-28T10:00:00Z');
const nextDay = new Date('2026-12-29T10:00:00Z');

/**
 * Why the WordPress plugin would refuse the file, or null. The rules and the numbers of its
 * `Lists::refresh()`, `Lists::clean()` and `IpRanges::is_too_wide()`: a refused file stops the
 * updates of every site.
 */
function pluginRefusal(file: PublicBotLists): string | null {
  if (Buffer.byteLength(JSON.stringify(file)) > 200_000) return 'too big';
  if (file.format !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(file.date)) return 'format or date';
  const needed = AI_BOT_CATALOG.flatMap((b) => (b.ipList ? [b.ipList] : []));
  const lists = Object.fromEntries(needed.map((id) => [id, file.lists[id]]));
  for (const [id, list] of Object.entries({ ...lists, cloudflare: file.cloudflare })) {
    if (!list?.length) return `${id}: empty`;
    const wide = list.find((p) => Number(p.split('/')[1]) < (p.includes(':') ? 24 : 12));
    if (wide) return `${id}: ${wide} is too wide`;
  }
  return null;
}

/** Every download fails except the lists in `answers`: a failed list uses the snapshot. */
function mockFetch(answers: Record<string, string[]> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request) => {
      const id = Object.entries(IP_LIST_URLS).find(([, u]) => u === String(url))?.[0];
      if (!id || !answers[id]) throw new Error('network down');
      const prefixes = answers[id].map((p) =>
        p.includes(':') ? { ipv6Prefix: p } : { ipv4Prefix: p },
      );
      return new Response(JSON.stringify({ prefixes }), { status: 200 });
    }),
  );
}

describe('buildPublicLists', () => {
  beforeEach(() => resetIpLists());
  afterEach(() => vi.unstubAllGlobals());

  it('lists every bot of the catalog, in order, with a filled list', async () => {
    mockFetch();
    const file = await buildPublicLists(now);
    expect(file.format).toBe(1);
    expect(file.date).toBe('2026-12-28');
    expect(file.bots.map((b) => b.id)).toEqual(AI_BOT_CATALOG.map((b) => b.id));
    expect(file.bots.find((b) => b.id === 'ClaudeBot')).toEqual({
      id: 'ClaudeBot',
      label: 'ClaudeBot',
      group: 'training',
      list: 'anthropic',
    });
    expect(file.bots.find((b) => b.id === 'Bytespider')?.list).toBeNull();
    for (const b of file.bots)
      if (b.list) expect(file.lists[b.list].length, b.id).toBeGreaterThan(0);
    expect(Object.keys(file.lists).sort()).toEqual(Object.keys(IP_LIST_URLS).sort());
  });

  it('carries the ranges of Cloudflare, IPv4 and IPv6', async () => {
    mockFetch();
    const file = await buildPublicLists(now);
    expect(file.cloudflare).toContain('173.245.48.0/20');
    expect(file.cloudflare.some((p) => p.includes(':'))).toBe(true);
  });

  it('stays under 200,000 bytes, the limit of the plugin', async () => {
    mockFetch();
    const file = await buildPublicLists(now);
    expect(Buffer.byteLength(JSON.stringify(file))).toBeLessThan(200_000);
  });

  it('passes the checks of the plugin with the lists of today', async () => {
    mockFetch();
    expect(pluginRefusal(await buildPublicLists(now))).toBeNull();
  });

  it.each(['198.0.0.0/11', '0.0.0.0/0', '2001:c00::/23'])(
    'keeps the last good list of a company that publishes %s, and the others stay new',
    async (wide) => {
      mockFetch({ gptbot: ['192.0.2.0/24'] });
      await buildPublicLists(now);
      mockFetch({ gptbot: ['203.0.113.0/24', wide], ccbot: ['198.51.100.0/24'] });
      const file = await buildPublicLists(nextDay);
      expect(file.lists.gptbot).toEqual(['192.0.2.0/24']);
      expect(file.lists.ccbot).toEqual(['198.51.100.0/24']);
      expect(pluginRefusal(file)).toBeNull();
    },
  );

  it('uses the built-in list when the first download has a range that is too wide', async () => {
    mockFetch({ gptbot: ['203.0.113.0/24', '198.0.0.0/11'] });
    const file = await buildPublicLists(now);
    expect(file.lists.gptbot).toEqual([...snapshot.gptbot].sort());
    expect(pluginRefusal(file)).toBeNull();
  });

  it('uses the built-in list of the biggest list when the file is too big, and logs it', async () => {
    const huge = Array.from({ length: 12_000 }, (_, i) => `10.0.${i >> 8}.${i & 255}/32`);
    mockFetch({ gptbot: huge, ccbot: ['198.51.100.0/24'] });
    log.warn.mockClear();
    const file = await buildPublicLists(now);
    expect(file.lists.gptbot).toEqual([...snapshot.gptbot].sort());
    expect(file.lists.ccbot).toEqual(['198.51.100.0/24']);
    expect(pluginRefusal(file)).toBeNull();
    expect(log.warn).toHaveBeenCalledWith({ list: 'gptbot' }, expect.stringContaining('too big'));
  });

  it('writes IPv6 in lower case, in a stable order, without a double', async () => {
    mockFetch({
      gptbot: ['2001:DB8::/32', '192.0.2.0/24', '2001:db8::/32', '10.0.0.0/12'],
    });
    const first = await buildPublicLists(now);
    expect(first.lists.gptbot).toEqual(['10.0.0.0/12', '192.0.2.0/24', '2001:db8::/32']);
    resetIpLists();
    mockFetch({
      gptbot: ['10.0.0.0/12', '2001:db8::/32', '192.0.2.0/24'],
    });
    expect(JSON.stringify(await buildPublicLists(now))).toBe(JSON.stringify(first));
  });

  it('uses the UTC day of the given time', async () => {
    mockFetch();
    const file = await buildPublicLists(new Date('2026-12-28T23:59:59-05:00'));
    expect(file.date).toBe('2026-12-29');
  });
});

describe('parseCloudflareLines', () => {
  it('reads one prefix on each line and ignores empty lines', () => {
    expect(parseCloudflareLines('173.245.48.0/20\n103.21.244.0/22\n', 4)).toEqual([
      '173.245.48.0/20',
      '103.21.244.0/22',
    ]);
    expect(parseCloudflareLines('2400:cb00::/32\r\n2606:4700::/32', 6)).toEqual([
      '2400:cb00::/32',
      '2606:4700::/32',
    ]);
  });

  it('stops on a bad line, an empty answer, a wrong family or a too wide prefix', () => {
    expect(() => parseCloudflareLines('173.245.48.0/20\n<html>', 4)).toThrow();
    expect(() => parseCloudflareLines('', 4)).toThrow();
    expect(() => parseCloudflareLines('\n\n', 6)).toThrow();
    expect(() => parseCloudflareLines('2400:cb00::/32', 4)).toThrow();
    expect(() => parseCloudflareLines('173.245.48.0/20', 6)).toThrow();
    expect(() => parseCloudflareLines('0.0.0.0/0', 4)).toThrow();
    expect(() => parseCloudflareLines('173.245.48.0/20\n104.0.0.0/11', 4)).toThrow();
    expect(() => parseCloudflareLines('173.245.48.0/33', 4)).toThrow();
  });

  it('needs a length in each line, so a cut last line is no valid address', () => {
    expect(() => parseCloudflareLines('173.245.48.0/20\n103.21.244.0', 4)).toThrow();
    expect(() => parseCloudflareLines('2400:cb00::', 6)).toThrow();
  });
});
