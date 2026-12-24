import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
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
const failure = (code: string, extra = {}, text = '') =>
  Object.assign(new Error(text || 'made-up-pw@db.invalid:5432 failed'), { code, ...extra });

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
      'GenReady could not connect to the database: nothing answers at the host and port in DATABASE_URL (ECONNREFUSED). Check that the database runs and that both are right, then start GenReady again.',
    );
    expect(Date.now() - started).toBeGreaterThanOrEqual(59_000);
    expect(Date.now() - started).toBeLessThanOrEqual(61_000);
    // One line for the whole wait, not one for each try.
    expect(console.log).toHaveBeenCalledTimes(1);
  });

  it('goes on when the database answers in time', async () => {
    let tries = 0;
    const client = clientThat((sql) => ({ rows: sql.includes('ours') ? [{ ours: true }] : [] }));
    const pool = fakePool(async () => {
      tries += 1;
      if (tries < 5) throw failure('57P03');
      return client;
    });
    const run = migrateSelfHost(pool);
    await vi.runAllTimersAsync();
    await run;
    expect(tries).toBe(5);
    expect(client.sent).toContain('COMMIT');
    expect(client.release).toHaveBeenCalledExactlyOnceWith();
  });

  // The likely reason of each case, and a wait only where a wait can help.
  it.each([
    ['ENOTFOUND', '', /host name in DATABASE_URL is not known/],
    ['EHOSTUNREACH', '', /host in DATABASE_URL did not answer in time/],
    ['', 'timeout exceeded when trying to connect', /host in DATABASE_URL did not answer in time/],
    ['ECONNRESET', '', /closed the connection/],
    ['', 'Connection terminated unexpectedly', /closed the connection/],
    ['57P03', 'the database system is starting up', /still starting/],
    ['53300', 'sorry, too many clients already', /too many open connections/],
    ['08P01', 'server login has been failing', /pooler/],
    ['XX000', 'made up', /an error that GenReady does not know \(XX000\)/],
  ])('waits for %s %s', async (code, text, sentence) => {
    const pool = fakePool(() => Promise.reject(failure(code, {}, text)));
    const message = messageOf(migrateSelfHost(pool));
    await vi.runAllTimersAsync();
    expect(await message).toMatch(/^GenReady could not connect to the database: /);
    expect(await message).toMatch(sentence);
    expect(vi.mocked(pool.connect).mock.calls.length).toBeGreaterThan(50);
  });

  it.each([
    ['28P01', '', /user name or password/],
    ['28000', '', /pg_hba\.conf.*sslmode=verify-full.*sslmode=no-verify.*certificate is then not/],
    ['3D000', '', /database that DATABASE_URL names does not exist/],
    ['08P01', 'no such database: made-up-pw', /database that DATABASE_URL names does not exist/],
    ['42501', '', /may not connect to this database.*GRANT CONNECT/],
    [
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      '',
      /cannot check the certificate.*no-verify.*then not checked/,
    ],
    ['SELF_SIGNED_CERT_IN_CHAIN', '', /cannot check the certificate/],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', '', /cannot check the certificate/],
    ['CERT_HAS_EXPIRED', '', /cannot check the certificate/],
    ['ERR_TLS_CERT_ALTNAME_INVALID', '', /cannot check the certificate/],
  ])('stops at once for %s %s', async (code, text, sentence) => {
    const pool = fakePool(() => Promise.reject(failure(code, { severity: 'FATAL' }, text)));
    expect(await messageOf(migrateSelfHost(pool))).toMatch(sentence);
    expect(pool.connect).toHaveBeenCalledTimes(1);
  });

  // The Neon driver gives the event of its WebSocket, with the error inside.
  it('reads the code of an error inside an event', async () => {
    const pool = fakePool(() => Promise.reject({ type: 'error', error: failure('ENOTFOUND') }));
    const message = messageOf(migrateSelfHost(pool));
    await vi.runAllTimersAsync();
    expect(await message).toContain('(ENOTFOUND)');
  });

  it.each([
    ['42501', /right to create schemas and tables.*own the tables that GenReady made/],
    ['55P03', /Another program keeps the database locked/],
    ['25006', /read-only/],
    ['3F000', /no schema "public"/],
    ['53100', /refused the update \(53100\)/],
    ['57P01', /connection to the database broke/],
  ])('explains %s from Postgres during the update and undoes it', async (code, sentence) => {
    const client = clientThat((sql) => {
      if (sql.includes('drizzle')) throw failure(code, { severity: 'ERROR' });
      return { rows: [] };
    });
    expect(await messageOf(migrateSelfHost(fakePool(async () => client)))).toMatch(sentence);
    expect(client.sent.at(-1)).toBe('ROLLBACK');
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('explains a connection that breaks during the update', async () => {
    const client = clientThat((sql) => {
      if (sql.includes('drizzle')) throw failure('ECONNRESET');
      return { rows: [] };
    });
    expect(await messageOf(migrateSelfHost(fakePool(async () => client)))).toMatch(
      /connection to the database broke during the update \(ECONNRESET\)/,
    );
  });

  it('says it when the image has no update files', async () => {
    const pool = fakePool(async () => clientThat(() => ({ rows: [] })));
    expect(await messageOf(migrateSelfHost(pool, { folder: '/nowhere' }))).toMatch(
      /migrations\/selfhost/,
    );
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

/** The first answers of a Postgres server, so that the texts come from the real driver. */
const REPLIES = {
  noTls: [Buffer.from('N')],
  // The driver looks at its password when the server continues.
  askPassword: [
    message('R', '\0\0\0\x0aSCRAM-SHA-256\0\0'),
    message('R', '\0\0\0\x0br=nonce,s=c2FsdA==,i=4096'),
  ],
  unknownDatabase: [message('E', 'SFATAL\0VFATAL\0C08P01\0Mno such database: made-up-pw\0\0')],
};
function message(type: string, text: string): Buffer {
  const body = Buffer.from(text, 'latin1');
  const length = Buffer.alloc(4);
  length.writeInt32BE(body.length + 4);
  return Buffer.concat([Buffer.from(type), length, body]);
}

describe('migrateSelfHost with the errors of the real driver', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    ['noTls', 'u:made-up-pw', '?sslmode=verify-full', /has no encrypted connections/],
    ['askPassword', 'u', '', /DATABASE_URL has no password/],
    ['unknownDatabase', 'u:made-up-pw', '', /does not exist/],
  ] as const)('stops at once: %s', async (reply, user, query, sentence) => {
    const connections: Socket[] = [];
    const server = createServer((socket) => {
      connections.push(socket);
      socket.on('error', () => {});
      const answers = [...REPLIES[reply]];
      socket.on('data', () => socket.write(answers.shift() ?? ''));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    vi.stubEnv('DATABASE_URL', `postgresql://${user}@127.0.0.1:${port}/app${query}`);
    vi.stubEnv('DATABASE_DRIVER', 'pg');
    for (const name of ['PGPASSWORD', 'PGSSLMODE']) vi.stubEnv(name, undefined);
    vi.stubEnv('PGPASSFILE', '/nowhere');
    vi.resetModules();
    const { pool } = await import('../db');
    try {
      const text = await messageOf(migrateSelfHost(pool));
      expect(text).toMatch(/^GenReady could not connect to the database: /);
      expect(text).toMatch(sentence);
      expect(connections).toHaveLength(1);
    } finally {
      await pool.end();
      for (const socket of connections) socket.destroy();
      server.close();
    }
  });
});

describe('migrations/selfhost', () => {
  // A start applies every missing file in one transaction, so that a failure
  // undoes all of them. CONCURRENTLY cannot run in a transaction. A value from
  // ALTER TYPE ... ADD VALUE cannot be used before the commit, so a later file
  // that uses it fails for people who skip a version. Use a text column, or
  // make a new type and change the column to it.
  it('holds no statement that does not work in one transaction', () => {
    const { entries } = JSON.parse(readFileSync('migrations/selfhost/meta/_journal.json', 'utf8'));
    expect(entries[0].tag).toBe('0000_baseline');
    for (const { tag } of entries as { tag: string }[]) {
      const sql = readFileSync(`migrations/selfhost/${tag}.sql`, 'utf8');
      expect(sql, tag).not.toMatch(/\bCONCURRENTLY\b/i);
      expect(sql, tag).not.toMatch(/\bADD\s+VALUE\b/i);
      expect(sql, tag).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK|VACUUM)\b/im);
    }
  });
});
