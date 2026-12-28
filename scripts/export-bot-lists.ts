/**
 * Writes the two files that the WordPress plugin carries. When a list did not load from a
 * download today, the script names the lists, exits with code 1 and writes nothing: a release
 * must not carry old lists that look new.
 *   npx tsx scripts/export-bot-lists.ts <plugin folder>
 *
 *   <folder>/data/bot-lists.json              the public list file (as /api/bot-lists.json)
 *   <folder>/tests/fixtures/ai-bot-cases.json the cases that both languages test
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStaleLists } from '../server/services/aiBots/ipLists';
import { buildPublicLists } from '../server/services/aiBots/publicLists';

const CASES = fileURLToPath(new URL('../shared/aiBotCases.json', import.meta.url));

async function main(): Promise<void> {
  const folder = process.argv[2];
  if (!folder) {
    console.error('Use: npx tsx scripts/export-bot-lists.ts <plugin folder>');
    process.exit(2);
  }
  const root = resolve(folder);
  const listFile = join(root, 'data', 'bot-lists.json');
  const casesFile = join(root, 'tests', 'fixtures', 'ai-bot-cases.json');
  const now = new Date();
  const file = await buildPublicLists(now);
  const stale = await getStaleLists(now);
  if (stale.length > 0) {
    console.error(`Not loaded live, nothing written: ${stale.join(', ')}`);
    process.exit(1);
  }
  const body = JSON.stringify(file, null, 1) + '\n';
  mkdirSync(dirname(listFile), { recursive: true });
  mkdirSync(dirname(casesFile), { recursive: true });
  writeFileSync(listFile, body);
  copyFileSync(CASES, casesFile);
  console.log(`${listFile}: ${Buffer.byteLength(body)} bytes`);
  console.log(casesFile);
  process.exit(0);
}

void main();
