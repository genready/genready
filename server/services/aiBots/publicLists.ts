import { isIP } from 'node:net';
import { AI_BOT_CATALOG, type AiBotGroup, type IpListId } from '@shared/aiBots';
import { createLogger } from '../../utils/logger';
import { getIpPrefixes, parsePrefixes } from './ipLists';
// esbuild inlines this file into the server bundle. `scripts/update-ai-bot-ips.ts` writes it.
import cloudflareFile from './cloudflareRanges.json';
import snapshotFile from './ipListSnapshot.json';

const log = createLogger('aiBotLists');

/** `Lists::MAX_BYTES` of the WordPress plugin: it refuses a bigger file. */
const MAX_BYTES = 200_000;

/** The public file of the published bot addresses. The WordPress plugin downloads it. */
export interface PublicBotLists {
  format: 1;
  /** The UTC day when the file was made, YYYY-MM-DD. It is not the day of the operator lists. */
  date: string;
  bots: { id: string; label: string; group: AiBotGroup; list: IpListId | null }[];
  lists: Record<IpListId, string[]>;
  /** The ranges of Cloudflare: a request from one of them is not the address of a visitor. */
  cloudflare: string[];
}

/** Lower case, sorted, no double: two exports of the same data are equal. */
function stable(prefixes: readonly string[]): string[] {
  return [...new Set(prefixes.map((p) => p.toLowerCase()))].sort();
}

/**
 * The prefixes of a text with one prefix on each line (the files of Cloudflare). Throws for
 * a bad line, a line of the other family, a too wide prefix or an empty answer.
 */
export function parseCloudflareLines(text: string, family: 4 | 6): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const prefix = line.trim();
    if (!prefix) continue;
    // A cut last line ("173.245.48.0") must not pass as a single address.
    if (!prefix.includes('/')) throw new Error('no prefix length');
    if (isIP(prefix.split('/')[0]) !== family) throw new Error('wrong address family');
    out.push(...parsePrefixes({ prefixes: [{ ipv4Prefix: prefix }] }));
  }
  if (out.length === 0) throw new Error('no prefix');
  return out;
}

/**
 * The public file. The plugin refuses the complete file for one too wide prefix or for its
 * size, so neither may go out. `ipLists.ts` keeps the last good list (or the built-in one)
 * of a company that publishes a too wide prefix. A too big file gets the built-in list in
 * place of its biggest one, until it fits.
 */
export async function buildPublicLists(now: Date = new Date()): Promise<PublicBotLists> {
  const prefixes = await getIpPrefixes(now);
  const lists = Object.fromEntries(
    Object.entries(prefixes).map(([id, list]) => [id, stable(list)]),
  ) as Record<IpListId, string[]>;
  const file: PublicBotLists = {
    format: 1,
    date: now.toISOString().slice(0, 10),
    bots: AI_BOT_CATALOG.map((b) => ({
      id: b.id,
      label: b.label,
      group: b.group,
      list: b.ipList,
    })),
    lists,
    cloudflare: stable(cloudflareFile),
  };
  const biggestFirst = (Object.keys(lists) as IpListId[]).sort(
    (a, b) => lists[b].length - lists[a].length,
  );
  for (const id of biggestFirst) {
    if (Buffer.byteLength(JSON.stringify(file)) <= MAX_BYTES) break;
    lists[id] = stable(snapshotFile[id]);
    log.warn({ list: id }, 'public list file too big, built-in list used');
  }
  return file;
}
