import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AI_BOT_CATALOG } from '@shared/aiBots';
import { IP_LIST_URLS, resetIpLists } from './ipLists';
import { buildPublicLists, parseCloudflareLines } from './publicLists';

vi.mock('../../utils/logger', () => {
  const log = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  return { createLogger: () => log, logger: log };
});

const now = new Date('2026-12-28T10:00:00Z');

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

  it('stays under 1,000,000 bytes', async () => {
    mockFetch();
    expect(JSON.stringify(await buildPublicLists(now)).length).toBeLessThan(1_000_000);
  });

  it('writes IPv6 in lower case, in a stable order, without a double', async () => {
    mockFetch({
      gptbot: ['2001:DB8::/32', '192.0.2.0/24', '2001:db8::/32', '10.0.0.0/8'],
    });
    const first = await buildPublicLists(now);
    expect(first.lists.gptbot).toEqual(['10.0.0.0/8', '192.0.2.0/24', '2001:db8::/32']);
    resetIpLists();
    mockFetch({
      gptbot: ['10.0.0.0/8', '2001:db8::/32', '192.0.2.0/24'],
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
    expect(() => parseCloudflareLines('173.245.48.0/33', 4)).toThrow();
  });

  it('needs a length in each line, so a cut last line is no valid address', () => {
    expect(() => parseCloudflareLines('173.245.48.0/20\n103.21.244.0', 4)).toThrow();
    expect(() => parseCloudflareLines('2400:cb00::', 6)).toThrow();
  });
});
