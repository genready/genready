import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The daily AI tracking part of the cleanup: the privacy policy promises that the
// answer texts go after 90 days, and the operator gets a mail before the database
// grows too large. The database is a mock: aiTrackingCleanup.db.test.ts proves the SQL.

const h = vi.hoisted(() => ({
  query: vi.fn(),
  execute: vi.fn(),
  deleteOldSecurityLogs: vi.fn(),
  sendOpsAlert: vi.fn(),
}));

vi.mock('../db', () => {
  const where = () => Object.assign(Promise.resolve(), { returning: async () => [] });
  const select: Record<string, unknown> = {
    from: () => select,
    innerJoin: () => select,
    where: () => select,
    then: (resolve: (v: unknown[]) => void) => resolve([]),
  };
  return {
    pool: { query: h.query },
    db: { delete: () => ({ where }), select: () => select, execute: h.execute },
  };
});
vi.mock('../storage', () => ({ storage: { deleteOldSecurityLogs: h.deleteOldSecurityLogs } }));
vi.mock('../services/opsAlert', () => ({ sendOpsAlert: h.sendOpsAlert }));

const NOW = new Date('2026-12-16T10:00:00Z');
const HOUR_MS = 60 * 60 * 1000;
const GB = 1_000_000_000;
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR_MS);

type Reply = { rows?: unknown[]; rowCount?: number };
let deleteReplies: (() => Reply)[];
let gapReplies: (() => Reply)[];
let textReplies: (() => Reply)[];
let databaseBytes: unknown;
let tables: unknown[];

const isDelete = ([sql]: unknown[]) => String(sql).includes('DELETE FROM ai_answer_texts');
const deletes = () => h.query.mock.calls.filter(isDelete);
const gapDeletes = (table?: string) =>
  h.query.mock.calls.filter(([sql]) => String(sql).includes(`DELETE FROM ${table ?? 'ai_gap_'}`));
const sizeReads = () =>
  h.query.mock.calls.filter(([sql]) => String(sql).includes('pg_database_size'));

// The day markers are in the module, so each test gets a fresh one.
let cleanup: typeof import('../cleanup');
let warn: ReturnType<typeof vi.spyOn>;
const warned = () => warn.mock.calls.map((c: unknown[]) => c.join(' '));
const sizeLines = () => warned().filter((line: string) => line.includes('[db-size]'));

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.resetModules();
  vi.stubEnv('DB_SIZE_ALERT_GB', '10');
  deleteReplies = [];
  gapReplies = [];
  textReplies = [];
  databaseBytes = String(2 * GB);
  tables = [
    { name: 'app_events', bytes: '219000000' },
    { name: 'ai_answer_texts', bytes: '18400000' },
  ];
  h.execute.mockReset().mockResolvedValue(undefined);
  h.deleteOldSecurityLogs.mockReset().mockResolvedValue(0);
  h.sendOpsAlert.mockReset().mockResolvedValue(undefined);
  h.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('DELETE FROM ai_answer_texts')) {
      return (deleteReplies.shift() ?? (() => ({ rowCount: 0 })))();
    }
    if (sql.includes('DELETE FROM ai_gap_')) {
      return (gapReplies.shift() ?? (() => ({ rowCount: 0 })))();
    }
    if (sql.includes('UPDATE ai_listen_posts')) {
      return (textReplies.shift() ?? (() => ({ rowCount: 0 })))();
    }
    if (sql.includes('pg_database_size')) return { rows: [{ bytes: databaseBytes }] };
    return { rows: tables };
  });
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  cleanup = await import('../cleanup');
});

afterEach(() => {
  warn.mockRestore();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const batchOf = (rowCount: number) => () => ({ rowCount });

describe('purgeOldAnswerTexts', () => {
  it('purgeOldAnswerTexts deletes in batches until a short batch', async () => {
    deleteReplies = [batchOf(5000), batchOf(5000), batchOf(12)];
    expect(await cleanup.purgeOldAnswerTexts(NOW)).toBe(10_012);

    expect(deletes()).toHaveLength(3);
    for (const [, params] of deletes()) {
      expect(params).toEqual([new Date('2026-09-17T10:00:00Z'), 5000]);
    }
  });

  it('deletes only answer texts: the facts and the sources stay', async () => {
    await cleanup.purgeOldAnswerTexts(NOW);
    expect(h.query).toHaveBeenCalledTimes(1);
    const sql = String(h.query.mock.calls[0][0]);
    expect(sql.match(/DELETE FROM \w+/g)).toEqual(['DELETE FROM ai_answer_texts']);
  });

  it('stops at the limit of batches, so one run always ends', async () => {
    deleteReplies = Array.from({ length: 1000 }, () => batchOf(5000));
    const total = await cleanup.purgeOldAnswerTexts(NOW);
    expect(total).toBe(deletes().length * 5000);
    expect(deletes().length).toBeLessThanOrEqual(50);
  });
});

describe('purgeOldGapWeeks', () => {
  // NOW is Wednesday 2026-12-16, so its week starts on 2026-12-14, and 26 weeks before is 2026-06-15.
  const CUTOFF = '2026-06-15';

  it('deletes the lists and the build rows of weeks older than 26 weeks, in batches', async () => {
    gapReplies = [batchOf(5000), batchOf(3), batchOf(12)];
    expect(await cleanup.purgeOldGapWeeks(NOW)).toBe(5015);

    const weeks = gapDeletes('ai_gap_weeks');
    const builds = gapDeletes('ai_gap_builds');
    expect(weeks).toHaveLength(2);
    expect(builds).toHaveLength(1);
    for (const [sql, params] of [...weeks, ...builds]) {
      expect(String(sql)).toContain('week_start < $1');
      expect(params).toEqual([CUTOFF, 5000]);
    }
  });

  it('stops at the limit of batches, so one run always ends', async () => {
    gapReplies = Array.from({ length: 1000 }, () => batchOf(5000));
    await cleanup.purgeOldGapWeeks(NOW);
    expect(gapDeletes().length).toBeLessThanOrEqual(40);
  });

  it('touches no other table: the gap tables and the Listen rows of the same weeks', async () => {
    await cleanup.purgeOldGapWeeks(NOW);
    const tables = h.query.mock.calls.map(([sql]) => String(sql).match(/DELETE FROM (\w+)/)![1]);
    expect(tables.sort()).toEqual([
      'ai_gap_builds',
      'ai_gap_weeks',
      'ai_listen_jobs',
      'ai_listen_posts',
    ]);
  });

  it('deletes the Listen posts and jobs of weeks older than 26 weeks', async () => {
    await cleanup.purgeOldGapWeeks(NOW);
    for (const table of ['ai_listen_posts', 'ai_listen_jobs']) {
      const calls = gapDeletes(table);
      expect(calls).toHaveLength(1);
      expect(String(calls[0][0])).toContain('week_start < $1');
      expect(calls[0][1]).toEqual([CUTOFF, 5000]);
    }
  });
});

describe('purgeOldListenText', () => {
  const textUpdates = () =>
    h.query.mock.calls.filter(([sql]) => String(sql).includes('UPDATE ai_listen_posts'));

  it('empties the text columns of posts of weeks older than 90 days, in batches', async () => {
    textReplies = [batchOf(5000), batchOf(7)];
    expect(await cleanup.purgeOldListenText(NOW)).toBe(5007);
    expect(textUpdates()).toHaveLength(2);
    const [sql, params] = textUpdates()[0];
    expect(String(sql)).toMatch(/SET excerpt = NULL, title = NULL, top_comments = NULL/);
    expect(String(sql)).toContain('week_start < $1');
    // NOW is 2026-12-16: 90 days before is 2026-09-17.
    expect(params).toEqual(['2026-09-17', 5000]);
  });

  it('stops at the limit of batches, so one run always ends', async () => {
    textReplies = Array.from({ length: 1000 }, () => batchOf(5000));
    await cleanup.purgeOldListenText(NOW);
    expect(textUpdates().length).toBeLessThanOrEqual(20);
  });
});

describe('checkDatabaseSize', () => {
  it('logs one line with the size and the largest tables', async () => {
    await cleanup.checkDatabaseSize(NOW);
    expect(warned()).toEqual([
      '[db-size] database 2.00 GB; largest tables: app_events 0.22 GB, ai_answer_texts 0.02 GB',
    ]);
    expect(h.sendOpsAlert).not.toHaveBeenCalled();
  });

  it('checkDatabaseSize alerts once a day above the limit', async () => {
    databaseBytes = String(10.5 * GB);
    await cleanup.checkDatabaseSize(NOW);
    await cleanup.checkDatabaseSize(later(1));
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(1);
    const [subject, text] = h.sendOpsAlert.mock.calls[0];
    expect(subject).toContain('database');
    expect(text).toContain('10.50 GB');
    expect(text).toContain('10 GB');
    expect(text).toContain('app_events 0.22 GB');

    await cleanup.checkDatabaseSize(later(24));
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(2);
  });

  it('does not alert at the limit', async () => {
    databaseBytes = String(10 * GB);
    await cleanup.checkDatabaseSize(NOW);
    expect(h.sendOpsAlert).not.toHaveBeenCalled();
  });

  it.each([
    ['a size that is no number', () => (databaseBytes = 'much')],
    ['a size of null', () => (databaseBytes = null)],
    ['a table without a size', () => (tables = [{ name: 'app_events' }])],
  ])('gives one log line and no alert for %s', async (_name, arrange) => {
    arrange();
    await expect(cleanup.checkDatabaseSize(NOW)).resolves.toBeUndefined();
    expect(warned()).toHaveLength(1);
    expect(warned()[0]).toMatch(/^\[db-size\] check failed: \w+$/);
    expect(h.sendOpsAlert).not.toHaveBeenCalled();
  });

  it('gives one log line without the message when the read is not allowed', async () => {
    h.query.mockRejectedValue(
      Object.assign(new Error('permission denied for SECRET'), { code: '42501' }),
    );
    await expect(cleanup.checkDatabaseSize(NOW)).resolves.toBeUndefined();
    expect(warned()).toHaveLength(1);
    expect(warned()[0]).toBe('[db-size] check failed: 42501');
    expect(warned()[0]).not.toContain('SECRET');
  });
});

describe('the daily part of runCleanup', () => {
  it('purges the Listen text once a UTC day, and an error in it stops nothing else', async () => {
    const updates = () =>
      h.query.mock.calls.filter(([sql]) => String(sql).includes('UPDATE ai_listen_posts'));
    await cleanup.runCleanup();
    vi.setSystemTime(later(1));
    await cleanup.runCleanup();
    expect(updates()).toHaveLength(1);

    vi.setSystemTime(later(14)); // 2026-12-17T00:00Z
    textReplies = [
      () => {
        throw Object.assign(new Error('SECRET'), { code: '57014' });
      },
    ];
    await cleanup.runCleanup();
    expect(updates()).toHaveLength(2);
    expect(warned()).toContain('[cleanup] Purge of Listen post text failed: 57014');
    expect(sizeReads().length).toBeGreaterThan(0);
    // An error leaves the day open: the next hour tries again.
    vi.setSystemTime(later(15));
    await cleanup.runCleanup();
    expect(updates()).toHaveLength(3);
  });

  it('runs both once a UTC day', async () => {
    await cleanup.runCleanup();
    vi.setSystemTime(later(1));
    await cleanup.runCleanup();
    expect(deletes()).toHaveLength(1);
    expect(sizeReads()).toHaveLength(1);

    vi.setSystemTime(later(14)); // 2026-12-17T00:00Z
    await cleanup.runCleanup();
    expect(deletes()).toHaveLength(2);
    expect(sizeReads()).toHaveLength(2);
  });

  it('cleanup continues when the text purge throws', async () => {
    deleteReplies = [
      () => {
        throw Object.assign(new Error('a SECRET in the message'), { code: '42P01' });
      },
    ];
    await cleanup.runCleanup();
    expect(warned().filter((line: string) => line.includes('answer texts'))).toEqual([
      '[cleanup] Purge of AI answer texts failed: 42P01',
    ]);
    expect(sizeLines()).toHaveLength(1);
    // The rate-limit purge is the last step of the cleanup.
    expect(h.execute).toHaveBeenCalledTimes(1);

    // The texts are still there, so the next hour tries again.
    vi.setSystemTime(later(1));
    await cleanup.runCleanup();
    expect(deletes()).toHaveLength(2);
    expect(sizeLines()).toHaveLength(1);
  });

  it('goes on in the next hour when a purge stopped at its limit', async () => {
    deleteReplies = Array.from({ length: 1000 }, () => batchOf(5000));
    await cleanup.runCleanup();
    const first = deletes().length;
    deleteReplies = [batchOf(7)];
    vi.setSystemTime(later(1));
    await cleanup.runCleanup();
    expect(deletes()).toHaveLength(first + 1);
    vi.setSystemTime(later(2));
    await cleanup.runCleanup();
    expect(deletes()).toHaveLength(first + 1);
  });

  it('purges the gap lists once a UTC day, and an error in it stops nothing else', async () => {
    await cleanup.runCleanup();
    vi.setSystemTime(later(1));
    await cleanup.runCleanup();
    expect(gapDeletes('ai_gap_weeks')).toHaveLength(1);

    gapReplies = [
      () => {
        throw Object.assign(new Error('a SECRET in the message'), { code: '42P01' });
      },
    ];
    vi.setSystemTime(later(14)); // 2026-12-17T00:00Z
    await cleanup.runCleanup();
    expect(warned().filter((line: string) => line.includes('gap lists'))).toEqual([
      '[cleanup] Purge of AI gap lists failed: 42P01',
    ]);
    expect(sizeLines()).toHaveLength(2);
    expect(deletes()).toHaveLength(2);

    // Not done on that day: the next hour tries again.
    vi.setSystemTime(later(15));
    await cleanup.runCleanup();
    expect(gapDeletes('ai_gap_weeks')).toHaveLength(3);
  });

  it('cleanup continues when the size check fails', async () => {
    databaseBytes = undefined;
    await cleanup.runCleanup();
    expect(sizeLines()).toEqual([expect.stringContaining('check failed')]);
    expect(h.execute).toHaveBeenCalledTimes(1);
  });

  it('tries a failed size check again in the next hour, and mails once', async () => {
    databaseBytes = undefined;
    await cleanup.runCleanup();
    expect(h.sendOpsAlert).not.toHaveBeenCalled();

    databaseBytes = String(11 * GB);
    for (const hours of [1, 2, 3]) {
      vi.setSystemTime(later(hours));
      await cleanup.runCleanup();
    }
    // One failed check, one good check, and no more on this day.
    expect(sizeReads()).toHaveLength(2);
    expect(h.sendOpsAlert).toHaveBeenCalledTimes(1);
  });
});
