/**
 * One-time clean-up: delete the false "AI crawlers blocked in robots.txt"
 * findings of sites where only a firewall blocks AI crawlers.
 *
 * Until December 2026 the fix plan of such a site said "Unblock AI crawlers in
 * robots.txt (0 pages)", and the finding was stored. It was never true.
 *
 * It deletes a row only when all of this is true:
 *   - it came from the site check, and its status is open or regressed,
 *   - the last run of the site with an AI access answer has 0 pages blocked by
 *     robots.txt and at least 1 page blocked by a firewall,
 *   - robots.txt blocked no page in an earlier run,
 *   - no run could miss such a block. Old scans stored "no robots.txt" when bot
 *     protection answered in place of the file.
 * It counts the other rows and keeps them.
 *
 *   S="npx tsx --env-file=.env scripts/delete-false-robots-findings.ts"
 *   $S                                              dry run
 *   $S --apply --expect N --backup /path/rows.json  N is the count of the dry run
 *   $S --restore /path/rows.json                    dry run of the way back
 *   $S --restore /path/rows.json --apply            the way back
 *
 * --backup gets the full rows before the delete. The file must be new and in no
 * git repository. It has customer data: delete it when you do not need it.
 * --restore puts back the rows of which the site has no newer one.
 *
 * It prints counts, the id and the robots.txt address of each finding to delete,
 * and for an error a code and one sentence. Look at each address before --apply:
 * an old scan could read a challenge page with status 200 as robots.txt, and the
 * stored data does not show this.
 */
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { and, eq, getTableColumns, inArray } from 'drizzle-orm';
import { AI_ACCESS_RULE } from '@shared/findings/rules';
import { domains } from '@shared/schemas/domains';
import { findings, type FindingRow } from '@shared/schemas/findings';
import type { AiAccessRun } from '../server/services/findings/trainingRow';

type Print = (line: string) => void;

const DOMAIN_OWNER = 'domain:';
const DELETABLE = ['open', 'regressed'];

/** A reason to stop. Its text has no id, address or SQL, so it can be printed. */
class Stop extends Error {}

const GROUPS = {
  delete: 'To delete',
  ignored: 'Kept, the owner ignored it',
  claimed: 'Kept, a user or a check says that it is fixed',
  notFirewallOnly: 'Kept, the last scan does not show a block by a firewall only',
  realBlock: 'Kept, robots.txt blocked pages in an earlier scan',
  doubt: 'Kept, a scan did not see robots.txt, so a real block is possible',
} as const;
type Group = keyof typeof GROUPS;

const UNSEEN_DOUBT =
  'Look at each address before --apply. An old scan could read a challenge page with status 200 as robots.txt. The stored data does not show this.';

/** What to do with one row. `runs` are the answers of its site, the newest first. */
function groupOf(status: string, runs: readonly AiAccessRun[]): Group {
  if (status === 'ignored') return 'ignored';
  if (!DELETABLE.includes(status)) return 'claimed';
  const answers = runs.map((run) => run.access);
  const [last] = answers;
  if (last?.totalBlockedPages !== 0 || !last.firewallBlockedPages) return 'notFirewallOnly';
  if (answers.some((a) => a.totalBlockedPages > 0)) return 'realBlock';
  if (answers.some((a) => !a.robotsFound && a.firewallBlockedPages !== 0)) return 'doubt';
  return 'delete';
}

const domainOf = (row: Pick<FindingRow, 'ownerKey'>) => row.ownerKey.slice(DOMAIN_OWNER.length);

// Loaded here, so that an import of this file does not open a database.
async function load() {
  const { db } = await import('../server/db');
  const { aiAccessRuns } = await import('../server/services/findings/trainingRow');
  return { db, aiAccessRuns };
}

interface Candidate {
  id: string;
  domainId: string;
  /** The run that the decision is about. */
  lastRunId: string;
}

async function select(print: Print): Promise<Candidate[]> {
  const { db, aiAccessRuns } = await load();
  const rows = await db
    .select({ id: findings.id, ownerKey: findings.ownerKey, status: findings.status })
    .from(findings)
    .where(and(eq(findings.ruleId, AI_ACCESS_RULE), eq(findings.scopeLevel, 'site')));

  const candidates: Candidate[] = [];
  const statuses: Record<string, string[]> = {};
  for (const row of rows) {
    if (!row.ownerKey.startsWith(DOMAIN_OWNER)) continue;
    const runs = await aiAccessRuns(domainOf(row));
    const group = groupOf(row.status, runs);
    (statuses[group] ??= []).push(row.status);
    if (group === 'delete') {
      candidates.push({ id: row.id, domainId: domainOf(row), lastRunId: runs[0].runId });
    }
  }
  for (const [group, label] of Object.entries(GROUPS)) {
    const all = statuses[group] ?? [];
    const counts = [...new Set(all)].map((s) => `${s} ${all.filter((x) => x === s).length}`);
    print(`${label}: ${all.length}${all.length > 0 ? ` (${counts.join(', ')})` : ''}`);
  }
  if (candidates.length === 0) return candidates;
  print(UNSEEN_DOUBT);
  const sites = await db
    .select({ id: domains.id, hostname: domains.hostname })
    .from(domains)
    .where(inArray(domains.id, [...new Set(candidates.map((c) => c.domainId))]));
  const hostOf = new Map(sites.map((site) => [site.id, site.hostname]));
  for (const { id, domainId } of candidates) {
    const host = hostOf.get(domainId);
    print(`${id} ${host ? `https://${host}/robots.txt` : '(no site)'}`);
  }
  return candidates;
}

/** Writes a new file that only its owner can read, in no git repository. */
function saveRows(path: string, rows: FindingRow[]): void {
  const file = resolve(path);
  if (!existsSync(dirname(file))) throw new Stop('the folder of the --backup file does not exist.');
  for (let dir = realpathSync(dirname(file)); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) throw new Stop('--backup is in a git repository.');
    if (dir === dirname(dir)) break;
  }
  if (existsSync(file)) throw new Stop('the --backup file exists already.');
  writeFileSync(file, JSON.stringify({ rows }, null, 2), { flag: 'wx', mode: 0o600, flush: true });
}

async function remove(expected: number, backup: string, print: Print): Promise<void> {
  const candidates = await select(print);
  if (candidates.length !== expected) {
    throw new Stop(`--expect is ${expected}, but ${candidates.length} findings match.`);
  }
  if (candidates.length === 0) return;
  const { db, aiAccessRuns } = await load();
  const lastRunOf = new Map(candidates.map((c) => [c.id, c.lastRunId]));

  const deleted = await db.transaction(async (tx) => {
    const locked: FindingRow[] = await tx
      .select()
      .from(findings)
      .where(and(inArray(findings.id, [...lastRunOf.keys()]), inArray(findings.status, DELETABLE)))
      .for('update');
    const rows: FindingRow[] = [];
    for (const row of locked) {
      const [last] = await aiAccessRuns(domainOf(row), tx);
      if (last?.runId === lastRunOf.get(row.id)) rows.push(row);
    }
    if (rows.length === 0) return 0;
    saveRows(backup, rows);
    const ids = rows.map((row) => row.id);
    await tx.delete(findings).where(inArray(findings.id, ids));
    return ids.length;
  });
  print(`Deleted: ${deleted}`);
  print(`Skipped, changed since the first read: ${candidates.length - deleted}`);
}

/** The rows of a --backup file, with their dates as dates. */
function readRows(path: string): FindingRow[] {
  let rows: unknown;
  try {
    rows = JSON.parse(readFileSync(path, 'utf8')).rows;
  } catch {
    throw new Stop('the --restore file could not be read.');
  }
  const ours = (row: Partial<FindingRow> | null) => row?.id && row.ruleId === AI_ACCESS_RULE;
  if (!Array.isArray(rows) || !rows.every(ours)) {
    throw new Stop('the --restore file is not from this script.');
  }
  const dates = Object.entries(getTableColumns(findings)).flatMap(([key, column]) =>
    column.dataType === 'date' ? [key] : [],
  );
  return rows.map((row) => ({
    ...row,
    ...Object.fromEntries(dates.flatMap((key) => (row[key] ? [[key, new Date(row[key])]] : []))),
  }));
}

async function restore(path: string, apply: boolean, print: Print): Promise<void> {
  const rows = readRows(path);
  if (!apply) {
    print(`Dry run: the file has ${rows.length} findings. Add --apply to restore them.`);
    return;
  }
  if (rows.length === 0) return;
  const { db } = await load();
  const back = await db
    .insert(findings)
    .values(rows)
    .onConflictDoNothing({ target: [findings.userId, findings.ownerKey, findings.fingerprint] })
    .returning({ id: findings.id });
  print(`Restored: ${back.length} of ${rows.length}`);
}

function readOptions(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        apply: { type: 'boolean', default: false },
        expect: { type: 'string' },
        backup: { type: 'string' },
        restore: { type: 'string' },
      },
    }).values;
  } catch {
    throw new Stop('an option is not correct. See the start of the script.');
  }
}

/** Runs the script and returns its exit code. */
export async function main(args: string[], print: Print): Promise<number> {
  try {
    const options = readOptions(args);
    if (options.restore) {
      await restore(options.restore, options.apply, print);
    } else if (options.apply) {
      if (!/^\d+$/.test(options.expect ?? '') || !options.backup) {
        throw new Stop('--apply needs --expect with the count of the dry run, and --backup.');
      }
      await remove(Number(options.expect), options.backup, print);
    } else {
      await select(print);
      print('Dry run: nothing was deleted.');
    }
    return 0;
  } catch (error) {
    if (error instanceof Stop) {
      print(`Stopped: ${error.message} Nothing was changed.`);
    } else {
      const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } };
      const known = [cause?.code, code].find((c) => typeof c === 'string' && /^\w+$/.test(c));
      print(
        `Stopped (${known ?? 'no code'}): the work did not finish. Do a dry run to see the state.`,
      );
    }
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), console.log).then(
    (code) => process.exit(code),
    () => process.exit(1),
  );
}
