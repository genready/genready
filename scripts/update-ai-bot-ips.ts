/**
 * Writes the snapshot of the published bot IP lists:
 *   npx tsx scripts/update-ai-bot-ips.ts
 *
 * The server uses the snapshot when a live download fails. The script keeps the old
 * prefixes of a list whose download fails and exits with code 1 in that case.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IP_LIST_URLS, parsePrefixes } from '../server/services/aiBots/ipLists';
import type { IpListId } from '../shared/aiBots';

const FILE = fileURLToPath(
  new URL('../server/services/aiBots/ipListSnapshot.json', import.meta.url),
);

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
  if (failed > 0) process.exit(1);
}

void main();
