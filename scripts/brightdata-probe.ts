/**
 * One-off probe: record the real shapes of Bright Data answers, to build the fixtures of Listen.
 *
 * Usage:
 *   BRIGHTDATA_API_KEY=... BRIGHTDATA_SERP_ZONE=... npx tsx scripts/brightdata-probe.ts <output-dir> [keyword]
 *
 * It sends 1 keyword trigger (2 posts), 1 comments trigger for the first post, 1 SERP query and
 * 1 X collect for the first X link of the SERP result. It polls each snapshot and writes the raw
 * downloads to <output-dir>. Use a folder outside the repo: the raw files hold author names.
 * Strip the author fields before a file becomes a fixture.
 * It prints counts and field names only. It never prints a record value, the key or the zone.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createBrightData,
  type BrightData,
  type DatasetCall,
} from '../server/services/listen/brightdata';
import { xStatusKey } from '../shared/listen';

const POLL_MS = 10_000;
const MAX_POLLS = 90;

const outDir = process.argv[2];
const keyword = process.argv[3] ?? 'llms.txt';
const bd = createBrightData(process.env);

if (!bd || !outDir) {
  console.error('Set BRIGHTDATA_API_KEY and BRIGHTDATA_SERP_ZONE, and pass an output directory.');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

function fieldNames(records: unknown): string[] {
  const names = new Set<string>();
  if (Array.isArray(records)) {
    for (const r of records) {
      if (r && typeof r === 'object') for (const k of Object.keys(r)) names.add(k);
    }
  }
  return [...names].sort();
}

function report(label: string, records: unknown): void {
  const count = Array.isArray(records) ? records.length : 0;
  console.log(`${label}: ${count} records; fields: ${fieldNames(records).join(', ') || '(none)'}`);
}

async function collect(
  client: BrightData,
  label: string,
  dataset: DatasetCall,
  inputs: Record<string, unknown>[],
): Promise<unknown> {
  const snapshot = await client.trigger(dataset, inputs);
  console.log(`${label}: triggered`);
  for (let i = 0; i < MAX_POLLS; i++) {
    const status = await client.progress(snapshot);
    if (status === 'failed') throw new Error(`${label}: the snapshot failed`);
    if (status === 'ready') {
      const records = await client.download(snapshot);
      writeFileSync(join(outDir, `${label}.json`), JSON.stringify(records, null, 2));
      report(label, records);
      return records;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`${label}: not ready after ${(MAX_POLLS * POLL_MS) / 60_000} minutes`);
}

async function main(client: BrightData): Promise<void> {
  const posts = await collect(client, 'reddit-posts', 'reddit_posts_keyword', [
    { keyword, date: 'Past week', num_of_posts: 2 },
  ]);
  const firstUrl = Array.isArray(posts)
    ? (posts.find((p) => typeof p?.url === 'string') as { url: string } | undefined)?.url
    : undefined;
  if (firstUrl) {
    await collect(client, 'reddit-comments', 'reddit_comments_url', [
      { url: firstUrl, days_back: 7 },
    ]);
  } else {
    console.log('reddit-comments: skipped, no post url');
  }

  const serp = await client.serp(`site:x.com ${keyword}`);
  writeFileSync(join(outDir, 'serp.json'), JSON.stringify(serp, null, 2));
  const organic = (serp as { organic?: unknown } | null)?.organic;
  console.log(
    `serp: top-level keys: ${Object.keys((serp as object) ?? {}).join(', ')}; organic: ${
      Array.isArray(organic) ? organic.length : 0
    }; organic fields: ${fieldNames(organic).join(', ') || '(none)'}`,
  );

  const xUrl = (Array.isArray(organic) ? organic : [])
    .map((o) => (o as { link?: unknown })?.link)
    .find((l): l is string => typeof l === 'string' && xStatusKey(l) !== null);
  if (xUrl) {
    await collect(client, 'x-posts', 'x_posts_url', [{ url: xUrl }]);
  } else {
    console.log('x-posts: skipped, the SERP result has no X post link');
  }
}

main(bd).catch((err: unknown) => {
  // A VendorError message has the call name and the status only.
  console.error(err instanceof Error ? err.message : 'probe failed');
  process.exit(1);
});
