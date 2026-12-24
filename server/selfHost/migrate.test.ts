import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import type { Pool } from '../dbTypes';
import { migrateSelfHost } from './migrate';

// The states of a real database are in migrate.db.test.ts. Here: what the
// server says when the database does not answer or refuses.
type Reply = { rows: unknown[] };

function fakePool(connect: () => Promise<unknown>): Pool {
  return { connect: vi.fn(connect) } as unknown as Pool;
}
function clientThat(answer: (sql: string) => Reply) {
  const sent: string[] = [];
  return {
    sent,
    on: vi.fn(),
    release: vi.fn(),
    query: vi.fn(async (sql: string) => {
      sent.push(sql);
      return answer(sql);
    }),
  };
}
/** Like an error of Node or of the driver: its message shows the address. */
const failure = (code: string, extra = {}) =>
  Object.assign(new Error('made-up-pw@db.invalid:5432 failed'), { code, ...extra });

async function messageOf(run: Promise<void>): Promise<string> {
  const error = await run.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(Error);
  expect(inspect(error)).not.toMatch(/made-up-pw|db\.invalid/);
  return (error as Error).message;
}

describe('migrateSelfHost without a usable database', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('gives up after 60 seconds and says what to check', async () => {
    const started = Date.now();
    const pool = fakePool(() => Promise.reject(failure('ECONNREFUSED')));
    const message = messageOf(migrateSelfHost(pool));
    await vi.runAllTimersAsync();
    expect(await message).toBe(
      'The database did not answer within 60 seconds (ECONNREFUSED). Check that it runs and that DATABASE_URL has the right host and port, then start GenReady again.',
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(59_000);
    expect(Date.now() - started).toBeLessThanOrEqual(61_000);
    // One line for the whole wait, not one for each try.
    expect(console.log).toHaveBeenCalledTimes(1);
  });

  it('goes on when the database answers in time', async () => {
    let tries = 0;
    const client = clientThat(() => ({ rows: [] }));
    const pool = fakePool(async () => {
      tries += 1;
      if (tries < 5) throw failure('57P03');
      return client;
    });
    const run = migrateSelfHost(pool);
    await vi.runAllTimersAsync();
    await run;
    expect(tries).toBe(5);
    expect(client.sent.at(-1)).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledExactlyOnceWith();
  });

  it.each([
    ['28P01', /user name or password in DATABASE_URL/],
    ['28000', /refused the connection.*sslmode=require/],
    ['3D000', /database that DATABASE_URL names does not exist/],
  ])('stops at once for %s', async (code, sentence) => {
    const pool = fakePool(() => Promise.reject(failure(code, { severity: 'FATAL' })));
    expect(await messageOf(migrateSelfHost(pool))).toMatch(sentence);
    expect(pool.connect).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['42501', /may not create tables/],
    ['55P03', /Another program keeps the database locked/],
    ['ECONNRESET', /connection to the database broke/],
  ])('explains %s during the update and undoes it', async (code, sentence) => {
    const client = clientThat((sql) => {
      if (sql.includes('to_regclass')) throw failure(code);
      return { rows: [] };
    });
    expect(await messageOf(migrateSelfHost(fakePool(async () => client)))).toMatch(sentence);
    expect(client.sent.at(-1)).toBe('ROLLBACK');
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('says it when the image has no update files', async () => {
    const pool = fakePool(async () => clientThat(() => ({ rows: [] })));
    expect(await messageOf(migrateSelfHost(pool, { folder: '/nowhere' }))).toMatch(
      /migrations\/selfhost/,
    );
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('migrations/selfhost', () => {
  // One transaction holds the lock and every update. These cannot run in it.
  it('holds no statement that needs to run outside a transaction', () => {
    const { entries } = JSON.parse(readFileSync('migrations/selfhost/meta/_journal.json', 'utf8'));
    expect(entries[0].tag).toBe('0000_baseline');
    for (const { tag } of entries as { tag: string }[]) {
      const file = `migrations/selfhost/${tag}.sql`;
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, 'utf8')).not.toMatch(
        /\bCONCURRENTLY\b|^\s*(BEGIN|COMMIT|ROLLBACK|VACUUM)\b/im,
      );
    }
  });
});
