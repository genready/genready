import { BlockList, isIP } from 'node:net';
import type { IpListId } from '@shared/aiBots';
import { createLogger } from '../../utils/logger';
// esbuild inlines this file into the server bundle, so it needs no path at run time.
import snapshotFile from './ipListSnapshot.json';

// The published IP lists of the bots. The log holds list ids and error labels
// only: an IP address of a visitor never reaches the log.
const log = createLogger('aiBotIps');

export const IP_LIST_URLS: Record<IpListId, string> = {
  gptbot: 'https://openai.com/gptbot.json',
  'oai-searchbot': 'https://openai.com/searchbot.json',
  'chatgpt-user': 'https://openai.com/chatgpt-user.json',
  perplexitybot: 'https://www.perplexity.ai/perplexitybot.json',
  'perplexity-user': 'https://www.perplexity.ai/perplexity-user.json',
  anthropic: 'https://claude.com/crawling/bots.json',
  ccbot: 'https://index.commoncrawl.org/ccbot.json',
  googlebot: 'https://developers.google.com/static/search/apis/ipranges/googlebot.json',
  bingbot: 'https://www.bing.com/toolbox/bingbot.json',
  duckassistbot: 'https://duckduckgo.com/duckassistbot.json',
  'mistralai-user': 'https://mistral.ai/mistralai-user-ips.json',
  applebot: 'https://search.developer.apple.com/applebot.json',
  amazonbot: 'https://amzndevresources.com/amazonbot/amazonbot-ip-addresses.json',
};

const LIST_IDS = Object.keys(IP_LIST_URLS) as IpListId[];
const DOWNLOAD_TIMEOUT_MS = 10_000;
/** A list that failed is tried again after this time, not on every call. */
const RETRY_AFTER_MS = 60 * 60 * 1000;

export interface IpLists {
  has(list: IpListId, ip: string): boolean;
}

/**
 * Valid prefixes ("address/length") of a published file. Throws when it holds none, and when
 * one is too wide: without that one range a real bot would count as not confirmed.
 */
export function parsePrefixes(json: unknown): string[] {
  const entries = (json as { prefixes?: unknown } | null)?.prefixes;
  if (!Array.isArray(entries)) throw new Error('no prefixes');
  const out: string[] = [];
  for (const entry of entries) {
    const raw =
      (entry as { ipv4Prefix?: unknown } | null)?.ipv4Prefix ??
      (entry as { ipv6Prefix?: unknown } | null)?.ipv6Prefix;
    if (typeof raw !== 'string') continue;
    if (isTooWide(raw)) throw new Error('prefix too wide');
    const parsed = splitPrefix(raw);
    if (parsed) out.push(`${parsed.address}/${parsed.length}`);
  }
  if (out.length === 0) throw new Error('no valid prefix');
  return out;
}

/**
 * The widest prefix that is believed. One wrong entry such as 0.0.0.0/0 would confirm every
 * visitor who names a bot. The widest published prefixes of December 2026 are /13 and /29
 * (Cloudflare). The same limits as `MIN_DOWNLOAD_LENGTH` of the WordPress plugin, which refuses
 * the complete public file for one wider prefix. Change both, the plugin first.
 */
const MIN_LENGTH = { 4: 12, 6: 24 } as const;

function isTooWide(text: string): boolean {
  const [address, length] = text.trim().split('/');
  const family = isIP(address);
  if ((family !== 4 && family !== 6) || !/^\d{1,3}$/.test(length ?? '')) return false;
  return Number(length) < MIN_LENGTH[family];
}

/** Holds the IPv6 forms of IPv4 addresses: a BlockList matches IPv4 addresses against them. */
const IPV4_IN_IPV6 = new BlockList();
IPV4_IN_IPV6.addSubnet('::', 16, 'ipv6');

/** The parts of a prefix, or null when it is broken, too wide or IPv4 written as IPv6. */
function splitPrefix(text: string): { address: string; length: number; family: 4 | 6 } | null {
  const [address, lengthText, ...rest] = text.trim().split('/');
  const family = isIP(address);
  if (rest.length > 0 || (family !== 4 && family !== 6)) return null;
  const max = family === 4 ? 32 : 128;
  const length = lengthText === undefined ? max : Number(lengthText);
  if (!/^\d{1,3}$/.test(lengthText ?? '0') || length > max) return null;
  if (isTooWide(text)) return null;
  if (family === 6 && IPV4_IN_IPV6.check(address, 'ipv6')) return null;
  return { address, length, family };
}

/** The prefixes that pass `splitPrefix`, with the matcher built from exactly these. */
function compile(prefixes: readonly string[]): { blocks: BlockList; prefixes: string[] } {
  const blocks = new BlockList();
  const kept: string[] = [];
  for (const prefix of prefixes) {
    const p = splitPrefix(prefix);
    if (!p) continue;
    blocks.addSubnet(p.address, p.length, p.family === 4 ? 'ipv4' : 'ipv6');
    kept.push(`${p.address}/${p.length}`);
  }
  return { blocks, prefixes: kept };
}

const MAPPED_V4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;

function matches(list: BlockList, ip: string): boolean {
  const text = ip.trim();
  const mapped = MAPPED_V4.exec(text)?.[1];
  const address = mapped && isIP(mapped) === 4 ? mapped : text;
  const family = isIP(address);
  if (family !== 4 && family !== 6) return false;
  return list.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

interface Entry {
  blocks: BlockList;
  /** The prefixes that `blocks` was built from. */
  prefixes: string[];
  /** UTC day (YYYY-MM-DD) of the last good download, or null for the snapshot. */
  loadedDay: string | null;
  failedAt: number | null;
}

let entries = new Map<IpListId, Entry>();
let running: Promise<void> | null = null;

function initialEntries(): Map<IpListId, Entry> {
  const snapshot = snapshotFile as Record<string, string[]>;
  return new Map(
    LIST_IDS.map((id) => [id, { ...compile(snapshot[id] ?? []), loadedDay: null, failedAt: null }]),
  );
}

async function download(id: IpListId): Promise<string[]> {
  const res = await fetch(IP_LIST_URLS[id], { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return parsePrefixes(await res.json());
}

/** Only a label, never the error text: a body can hold anything. */
function errorLabel(error: unknown): string {
  if (error instanceof Error && /^http \d{3}$/.test(error.message)) return error.message;
  if (error instanceof Error && error.message === 'no valid prefix') return 'no valid prefix';
  if (error instanceof Error && error.message === 'no prefixes') return 'no prefixes';
  if (error instanceof Error && error.message === 'prefix too wide') return 'prefix too wide';
  return error instanceof Error ? error.name : 'unknown';
}

async function refresh(now: Date): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const due = [...entries].filter(([, e]) => {
    if (e.loadedDay === day) return false;
    return e.failedAt === null || now.getTime() - e.failedAt >= RETRY_AFTER_MS;
  });
  await Promise.all(
    due.map(async ([id, e]) => {
      try {
        Object.assign(e, compile(await download(id)));
        e.loadedDay = day;
        e.failedAt = null;
      } catch (error) {
        e.failedAt = now.getTime();
        log.warn({ list: id, error: errorLabel(error) }, 'ip list download failed');
      }
    }),
  );
}

/** Starts the daily download once, however many callers wait for it. */
async function refreshed(now: Date): Promise<void> {
  if (entries.size === 0) entries = initialEntries();
  if (!running) {
    running = refresh(now).finally(() => {
      running = null;
    });
  }
  return running;
}

/**
 * The IP lists. Each list is downloaded once per UTC day. A list that fails keeps its last
 * good version, or the snapshot in the repo, and is tried again after an hour. Never throws.
 */
export async function getIpLists(now: Date = new Date()): Promise<IpLists> {
  await refreshed(now);
  const blocks = new Map([...entries].map(([id, e]) => [id, e.blocks]));
  return {
    has: (list, ip) => {
      const b = blocks.get(list);
      return b ? matches(b, ip) : false;
    },
  };
}

/**
 * The prefixes of every list: the same data and the same download rule as `getIpLists`.
 * Every prefix passed `splitPrefix` and is written as "address/length".
 */
export async function getIpPrefixes(now: Date = new Date()): Promise<Record<IpListId, string[]>> {
  await refreshed(now);
  return Object.fromEntries([...entries].map(([id, e]) => [id, [...e.prefixes]])) as Record<
    IpListId,
    string[]
  >;
}

/**
 * The lists that did not load from a download on the UTC day of `now`: they hold the
 * snapshot or an older download. A file for a release must not carry them.
 */
export async function getStaleLists(now: Date = new Date()): Promise<IpListId[]> {
  await refreshed(now);
  const day = now.toISOString().slice(0, 10);
  return [...entries].filter(([, e]) => e.loadedDay !== day).map(([id]) => id);
}

export function resetIpLists(): void {
  entries = new Map();
  running = null;
}
