import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../server/tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../server/db', async () => ({
  db: (await import('../server/tests/helpers/fakeDrizzle')).fakeDb.db,
}));

import { findings } from '@shared/schemas/findings';
import { domains, siteAnalyses } from '@shared/schemas/domains';
import { fakeDb } from '../server/tests/helpers/fakeDrizzle';
import { main } from './delete-false-robots-findings';

const HOST = 'customer.example';
const FIRST_SEEN = new Date('2026-10-01T10:00:00Z');

/** The row that "Unblock AI crawlers in robots.txt (0 pages)" left behind. */
const seedRow = (n: number, over: object = {}) =>
  fakeDb.seed(findings, {
    id: `id-${n}`,
    userId: 'user-1',
    ownerKey: `domain:d${n}`,
    fingerprint: `fp1:${n}`,
    targetKey: 'tg1:x',
    ruleId: 'crawl.robots.ai_blocked',
    scopeLevel: 'site',
    severity: 'critical',
    status: 'open',
    reason: 'a "note"',
    primaryUrl: `https://${HOST}/`,
    firstSeenAt: FIRST_SEEN,
    lastVerifiedAt: null,
    ...over,
  });

const FIREWALL_ONLY = {
  status: 'fail',
  robotsFound: true,
  bots: [],
  totalBlockedPages: 0,
  firewallBlockedPages: 3,
};
const REAL_BLOCK = { ...FIREWALL_ONLY, totalBlockedPages: 2 };
const NO_BLOCK = { ...FIREWALL_ONLY, status: 'pass', firewallBlockedPages: 0 };
/** What an old scan stored when bot protection answered in place of robots.txt. */
const NO_FILE = { ...FIREWALL_ONLY, robotsFound: false };
const NO_ANSWER = { status: 'error', firewallBlockedPages: 3 };

/** Complete runs of site `n`, the oldest first. */
function seedRuns(n: number, answers: object[], over: object = {}) {
  for (const aiAccess of answers) {
    fakeDb.seed(siteAnalyses, {
      domainId: `d${n}`,
      status: 'complete',
      completedAt: new Date(Date.UTC(2026, 0, fakeDb.rows(siteAnalyses).length + 1)),
      siteChecks: { aiAccess },
      ...over,
    });
  }
}

const left = () => fakeDb.rows(findings).map((row) => row.id);

let dir: string;
let backup: string;
let printed: string[];
const run = (...args: string[]) => main(args, (line) => printed.push(line));
const apply = (count: number) => run('--apply', '--expect', String(count), '--backup', backup);
const text = () => printed.join('\n');

beforeEach(() => {
  fakeDb.reset();
  fakeDb.configure({ uniques: [[findings, [['userId', 'ownerKey', 'fingerprint']]]] });
  dir = mkdtempSync(join(tmpdir(), 'robots-findings-'));
  backup = join(dir, 'rows.json');
  printed = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true });
});

describe('what the script selects', () => {
  it.each(['open', 'regressed'])('takes a row that is %s', async (status) => {
    seedRow(1, { status });
    seedRuns(1, [NO_BLOCK, FIREWALL_ONLY, NO_ANSWER]);
    seedRuns(1, [REAL_BLOCK], { status: 'failed' });
    seedRuns(1, [REAL_BLOCK], { siteChecks: null });
    expect(await run()).toBe(0);
    expect(text()).toContain('To delete: 1');
    expect(text()).toContain('id-1');
    expect(text()).toContain('Dry run');
    expect(left()).toEqual(['id-1']);
  });

  it.each<[string, object, object[], string]>([
    ['the owner ignored it', { status: 'ignored' }, [FIREWALL_ONLY], 'ignored 1'],
    ['a check called it fixed', { status: 'verified' }, [FIREWALL_ONLY], 'verified 1'],
    ['a user says that it is fixed', { status: 'fixed_pending' }, [FIREWALL_ONLY], 'pending 1'],
    ['an earlier run has a real block', {}, [REAL_BLOCK, FIREWALL_ONLY], 'open 1'],
    ['an earlier run could not see the file', {}, [NO_FILE, FIREWALL_ONLY], 'open 1'],
    ['the last run could not see the file', {}, [FIREWALL_ONLY, NO_FILE], 'open 1'],
    ['robots.txt blocks pages now', {}, [FIREWALL_ONLY, REAL_BLOCK], 'open 1'],
    ['no firewall blocks now', {}, [FIREWALL_ONLY, NO_BLOCK], 'open 1'],
    ['no run has an answer', {}, [NO_ANSWER], 'open 1'],
  ])('keeps the row and counts it when %s', async (_name, over, answers, count) => {
    seedRow(1, over);
    seedRuns(1, answers);
    expect(await run()).toBe(0);
    expect(text()).toContain('To delete: 0');
    expect(text()).toMatch(new RegExp(`^Kept.*: 1 \\(.*${count}\\)$`, 'm'));
    expect(text()).not.toContain('id-1');
  });

  it('prints where a person can read the robots.txt of each selected site', async () => {
    seedRow(1);
    seedRow(2);
    seedRuns(1, [FIREWALL_ONLY]);
    seedRuns(2, [REAL_BLOCK]);
    fakeDb.seed(domains, { id: 'd1', hostname: HOST });
    fakeDb.seed(domains, { id: 'd2', hostname: 'other.example' });
    await run();
    expect(printed).toContain(`id-1 https://${HOST}/robots.txt`);
    expect(text()).not.toContain('other.example');
  });

  it('names the doubt that it cannot see', async () => {
    seedRow(1);
    seedRuns(1, [FIREWALL_ONLY]);
    await run();
    expect(text()).toContain(
      'Look at each address before --apply. An old scan could read a challenge page with status 200 as robots.txt. The stored data does not show this.',
    );
  });

  it('says how many rows can hide a real block behind bot protection', async () => {
    seedRow(1);
    seedRuns(1, [NO_FILE, FIREWALL_ONLY]);
    await run();
    expect(text()).toMatch(/^Kept, a scan did not see robots\.txt.*: 1 \(open 1\)$/m);
  });

  it.each([
    ['is about one page', { scopeLevel: 'page' }],
    ['comes from the pages of the site', { scopeLevel: 'template' }],
    ['has another rule', { ruleId: 'crawl.firewall.blocks_ai' }],
  ])('does not look at a row that %s', async (_name, over) => {
    seedRow(1, over);
    seedRuns(1, [FIREWALL_ONLY]);
    await run();
    expect(text()).not.toMatch(/: [1-9]/);
  });
});

describe('--apply', () => {
  it('saves the full rows for the owner only, then deletes them', async () => {
    const row = { ...seedRow(1) };
    seedRow(2);
    seedRuns(1, [FIREWALL_ONLY]);
    seedRuns(2, [REAL_BLOCK]);
    expect(await apply(1)).toBe(0);
    expect(left()).toEqual(['id-2']);
    expect(text()).toContain('Deleted: 1');
    expect(statSync(backup).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(backup, 'utf8')).rows).toEqual([
      JSON.parse(JSON.stringify(row)),
    ]);
    expect(fakeDb.locks).toEqual([{ table: findings, strength: 'update' }]);
  });

  it.each<[string, () => string[]]>([
    ['another count', () => ['--expect', '2', '--backup', backup]],
    ['no count', () => ['--backup', backup]],
    ['a count that is no number', () => ['--expect', '1x', '--backup', backup]],
    ['no file for the rows', () => ['--expect', '1']],
  ])('deletes nothing with %s', async (_name, args) => {
    seedRow(1);
    seedRuns(1, [FIREWALL_ONLY]);
    expect(await run('--apply', ...args())).toBe(1);
    expect(left()).toEqual(['id-1']);
    expect(existsSync(backup)).toBe(false);
  });

  it('stops when the file exists, or when it is in a git repository', async () => {
    seedRow(1);
    seedRuns(1, [FIREWALL_ONLY]);
    writeFileSync(backup, 'keep');
    expect(await apply(1)).toBe(1);
    expect(readFileSync(backup, 'utf8')).toBe('keep');

    mkdirSync(join(dir, '.git'));
    mkdirSync(join(dir, 'sub'));
    backup = join(dir, 'sub', 'rows.json');
    expect(await apply(1)).toBe(1);
    expect(existsSync(backup)).toBe(false);
    expect(left()).toEqual(['id-1']);
  });

  it('works in one transaction and skips what changed after the first read', async () => {
    for (const n of [1, 2, 3]) {
      seedRow(n);
      seedRuns(n, [FIREWALL_ONLY]);
    }
    // Between the first read and the lock: a new run of site 1, and an owner who ignores 2.
    const transaction = vi.spyOn(fakeDb.db, 'transaction').mockImplementation(async (fn) => {
      seedRuns(1, [FIREWALL_ONLY]);
      Object.assign(fakeDb.rows(findings)[1], { status: 'ignored' });
      return fn(fakeDb.db);
    });
    expect(await apply(3)).toBe(0);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(left()).toEqual(['id-1', 'id-2']);
    expect(text()).toContain('Skipped, changed since the first read: 2');
    expect(JSON.parse(readFileSync(backup, 'utf8')).rows).toHaveLength(1);
  });

  it('prints only a code and one sentence when the database fails', async () => {
    seedRow(1);
    seedRuns(1, [FIREWALL_ONLY]);
    const cause = Object.assign(new Error(`connect ${HOST}`), { code: '57014' });
    const failure = new Error('Failed query: delete from "findings" params: id-1', { cause });
    vi.spyOn(fakeDb.db, 'transaction').mockRejectedValue(failure);
    expect(await apply(1)).toBe(1);
    expect(printed.at(-1)).toBe(
      'Stopped (57014): the work did not finish. Do a dry run to see the state.',
    );
    expect(printed.at(-1)).not.toMatch(/id-1|customer|delete from/);
  });
});

describe('--restore', () => {
  it('brings back the same rows, and never writes over a newer one', async () => {
    const rows = [1, 2].map((n) => {
      seedRuns(n, [FIREWALL_ONLY]);
      return { ...seedRow(n) };
    });
    await apply(2);
    expect(left()).toEqual([]);
    // The next scan of site 2 found a real block.
    seedRow(2, { id: 'newer' });

    expect(await run('--restore', backup)).toBe(0);
    expect(text()).toContain('Dry run');
    expect(left()).toEqual(['newer']);

    expect(await run('--restore', backup, '--apply')).toBe(0);
    expect(text()).toContain('Restored: 1 of 2');
    expect(fakeDb.rows(findings)[1]).toEqual(rows[0]);
    expect(left()).toEqual(['newer', 'id-1']);
  });

  it('refuses a file that this script did not write', async () => {
    writeFileSync(backup, '{"rows":[{"id":"x","ruleId":"other"}]}');
    expect(await run('--restore', backup, '--apply')).toBe(1);
    expect(left()).toEqual([]);
  });
});

it('prints no user, and no address but the robots.txt of a selected site', async () => {
  seedRow(1);
  fakeDb.seed(domains, { id: 'd1', hostname: HOST });
  seedRuns(1, [FIREWALL_ONLY]);
  await run();
  await apply(1);
  await run('--restore', backup, '--apply');
  const rest = text().replaceAll(`https://${HOST}/robots.txt`, '');
  expect(rest).not.toMatch(/customer|https?:|user-1|d1\b/);
});
