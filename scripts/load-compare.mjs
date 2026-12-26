/**
 * Puts the short results of many load checks into one text, to compare them:
 *
 *   node scripts/load-compare.mjs <folder with one folder for each run>
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SHORT_HEAD } from './load-report.mjs';
import { table } from './load-tools.mjs';

/** `results` have the folder name and what `shortResult` returned, or null without a result. */
export function compare(results) {
  const empty = (folder) => [`${folder}: no result`, ...SHORT_HEAD.slice(1).map(() => '-')];
  const rows = results.map(({ folder, short }) => short?.row ?? empty(folder));
  const details = results
    .filter(({ short }) => short)
    .flatMap(({ short: { row, parts } }) => [
      `## ${row[0]}`,
      ...parts.map(([title, text]) => `### ${title}\n\n${text}`),
    ]);
  return ['## All runs', table(SHORT_HEAD, rows), ...details].join('\n\n');
}

if (import.meta.main) {
  const root = process.argv[2];
  const results = readdirSync(root)
    .sort()
    .map((folder) => {
      const file = path.join(root, folder, 'short.json');
      return { folder, short: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null };
    });
  const text = compare(results);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
