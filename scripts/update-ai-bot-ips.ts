/**
 * Writes the snapshot of the published bot IP lists and the ranges of Cloudflare:
 *   npx tsx scripts/update-ai-bot-ips.ts
 *
 * The server uses the snapshot when a live download fails. The script keeps the old
 * prefixes of a list whose download fails and exits with code 1 in that case. The ranges
 * of Cloudflare are written only when both files are complete and valid: a bad line or an
 * empty answer keeps the old file.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IP_LIST_URLS, parsePrefixes } from '../server/services/aiBots/ipLists';
import { parseCloudflareLines } from '../server/services/aiBots/publicLists';
import type { IpListId } from '../shared/aiBots';

const FILE = fileURLToPath(
  new URL('../server/services/aiBots/ipListSnapshot.json', import.meta.url),
);
const CLOUDFLARE_FILE = fileURLToPath(
  new URL('../server/services/aiBots/cloudflareRanges.json', import.meta.url),
);
const CLOUDFLARE_URLS = [
  { url: 'https://www.cloudflare.com/ips-v4', family: 4 },
  { url: 'https://www.cloudflare.com/ips-v6', family: 6 },
] as const;

async function updateCloudflare(): Promise<boolean> {
  try {
    const ranges: string[] = [];
    for (const { url, family } of CLOUDFLARE_URLS) {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`http ${res.status}`);
      ranges.push(...parseCloudflareLines(await res.text(), family));
    }
    writeFileSync(CLOUDFLARE_FILE, JSON.stringify(ranges, null, 1) + '\n');
    console.log(`cloudflare: ${ranges.length} prefixes`);
    return true;
  } catch (error) {
    const old = JSON.parse(readFileSync(CLOUDFLARE_FILE, 'utf-8')) as string[];
    console.error(
      `cloudflare: FAILED (${error instanceof Error ? error.message : 'error'}), kept ${old.length} old prefixes`,
    );
    return false;
  }
}

async function main(): Promise<void> {
  const old = JSON.parse(readFileSync(FILE, 'utf-8')) as Record<string, string[]>;
  const next: Record<string, string[]> = {};
  let failed = 0;
  for (const id of Object.keys(IP_LIST_URLS) as IpListId[]) {
    try {
      const res = await fetch(IP_LIST_URLS[id], { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`http ${res.status}`);
      next[id] = parsePrefixes(await res.json());
      console.log(`${id}: ${next[id].length} prefixes`);
    } catch (error) {
      failed++;
      next[id] = old[id] ?? [];
      console.error(
        `${id}: FAILED (${error instanceof Error ? error.message : 'error'}), kept ${next[id].length} old prefixes`,
      );
    }
  }
  writeFileSync(FILE, JSON.stringify(next, null, 1) + '\n');
  if (!(await updateCloudflare())) failed++;
  if (failed > 0) process.exit(1);
}

void main();
