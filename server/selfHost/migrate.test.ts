import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { inspect } from 'node:util';
import type { Pool } from '../dbTypes';
import { countMissingUpdates, migrateSelfHost } from './migrate';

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
      'GenReady could not connect to the database: nothing answers at the host and port in DATABASE_URL (ECONNREFUSED). Check that the database runs and that both are right. With Docker Compose, check that the db container runs (docker compose ps). Then start GenReady again.',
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
    [
      'ENOTFOUND',
      '',
      /host name in DATABASE_URL is not known.*db container runs \(docker compose ps\)/,
    ],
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
    [
      '28P01',
      '',
      /user name or password.*POSTGRES_PASSWORD.*first password again.*delete the line.*data stays/,
    ],
    ['53100', '', /disk of the database is full/],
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
    ['53100', /^The disk of the database is full(?!.*github)/],
    ['53200', /refused the update \(53200\).*github/],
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

  it('says that the disk is full also for a statement of a file', async () => {
    const client = clientThat((sql) => {
      if (sql.includes('CREATE TABLE "')) throw failure('53100', { severity: 'ERROR' });
      return { rows: [] };
    });
    const text = await messageOf(migrateSelfHost(fakePool(async () => client)));
    expect(text).toMatch(/^The disk of the database is full/);
    expect(text).not.toMatch(/github/);
  });

  // The socket of a server on this computer appears when the server starts.
  it('waits for a socket file that does not exist yet', async () => {
    const pool = fakePool(() => Promise.reject(failure('ENOENT', { syscall: 'connect' })));
    const message = messageOf(migrateSelfHost(pool));
    await vi.runAllTimersAsync();
    expect(await message).toMatch(/nothing answers/);
    expect(vi.mocked(pool.connect).mock.calls.length).toBeGreaterThan(50);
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

/** The pool of server/db.ts with the `pg` driver, for this address. */
async function realPool(url: string): Promise<Pool> {
  vi.stubEnv('DATABASE_URL', url);
  vi.stubEnv('DATABASE_DRIVER', 'pg');
  for (const name of ['PGPASSWORD', 'PGSSLMODE']) vi.stubEnv(name, undefined);
  vi.stubEnv('PGPASSFILE', '/nowhere');
  vi.resetModules();
  return (await import('../db')).pool;
}

describe('migrateSelfHost with the errors of the real driver', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it.each([
    ['sslrootcert', '/nowhere/ca.crt', 'ENOENT'],
    ['sslkey', '/nowhere/client.key', 'ENOENT'],
    // Docker makes a folder when the file of a mount does not exist.
    ['sslrootcert', tmpdir(), 'EISDIR'],
  ])('stops at once when it cannot read %s=%s', async (setting, file, code) => {
    const pool = await realPool(
      `postgresql://u:made-up-pw@db.invalid/app?sslmode=verify-full&${setting}=${file}`,
    );
    const text = await messageOf(migrateSelfHost(pool));
    expect(text).toMatch(/cannot read .*sslrootcert.*inside the container/);
    expect(text).toContain(`(${code})`);
    // Node does not give the path when it is a folder.
    if (code === 'ENOENT') expect(text).toContain(`"${file}"`);
    await pool.end();
  });

  it('prints no stack trace when the connection drops at the first query', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const uncaught = vi.fn();
    process.on('uncaughtException', uncaught);
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      const first = connections === 1;
      socket.on('error', () => {});
      socket.once('data', () => {
        if (!first) return socket.write(REPLIES.unknownDatabase[0]);
        socket.write(Buffer.concat([message('R', '\0\0\0\0'), message('Z', 'I')]));
        socket.once('data', () => socket.destroy());
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const pool = await realPool(`postgresql://u:made-up-pw@127.0.0.1:${port}/app`);
    try {
      expect(await messageOf(migrateSelfHost(pool))).toMatch(/does not exist/);
      expect(connections).toBe(2);
      expect(uncaught).not.toHaveBeenCalled();
    } finally {
      process.off('uncaughtException', uncaught);
      await pool.end();
      server.close();
    }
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
    const pool = await realPool(`postgresql://${user}@127.0.0.1:${port}/app${query}`);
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
  it('holds no statement that a start cannot run or explain safely', () => {
    const { entries } = JSON.parse(readFileSync('migrations/selfhost/meta/_journal.json', 'utf8'));
    expect(entries[0].tag).toBe('0000_baseline');
    for (const { tag } of entries as { tag: string }[]) {
      const sql = readFileSync(`migrations/selfhost/${tag}.sql`, 'utf8');
      expect(sql, tag).not.toMatch(/\bCONCURRENTLY\b/i);
      expect(sql, tag).not.toMatch(/\bADD\s+VALUE\b/i);
      // The start prints the text of some errors, and these can put values in it.
      expect(sql, tag).not.toMatch(/\bcurrent_setting\s*\(|\bRAISE\b/i);
      expect(sql, tag).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK|VACUUM)\b/im);
    }
  });
});

describe('countMissingUpdates, for the setup check', () => {
  const journal = JSON.parse(
    readFileSync(new URL('../../migrations/selfhost/meta/_journal.json', import.meta.url), 'utf8'),
  ) as { entries: { when: number }[] };
  const times = journal.entries.map(({ when }) => ({ created_at: String(when) }));

  interface State {
    record: { created_at: string }[] | null;
    tables: boolean;
    ours?: boolean;
  }
  const database = ({ record, tables, ours = true }: State) =>
    clientThat((sql) => {
      if (sql.includes('ours')) return { rows: [{ ours }] };
      if (sql.includes("to_regclass('public.users') IS NOT NULL")) {
        return { rows: [{ found: tables }] };
      }
      if (sql.includes('to_regclass')) return { rows: [{ found: record !== null }] };
      return { rows: record ?? [] };
    });
  const count = async (state: State) => {
    const client = database(state);
    try {
      return await countMissingUpdates(fakePool(async () => client));
    } finally {
      expect(client.release).toHaveBeenCalledOnce();
      // Without it, a connection that breaks ends the command with a stack trace.
      expect(client.on).toHaveBeenCalledWith('error', expect.any(Function));
      // Only reads.
      for (const sql of client.sent) expect(sql).toMatch(/^SELECT /);
    }
  };

  it('is 0 when the tables are of this version', async () => {
    expect(await count({ record: times, tables: true })).toBe(0);
  });

  it('counts every update for an empty database, and the last one after an upgrade', async () => {
    expect(await count({ record: null, tables: false })).toBe(times.length);
    if (times.length > 1) {
      expect(await count({ record: times.slice(0, -1), tables: true })).toBe(1);
    }
  });

  it.each<[string, State, RegExp]>([
    ['tables of db:push', { record: null, tables: true }, /already has tables/],
    [
      'the record of another program',
      { record: [{ created_at: '1' }], tables: true },
      /already has tables/,
    ],
    [
      'a newer version',
      { record: [...times, { created_at: '9999999999999' }], tables: true },
      /newer version/,
    ],
    ['another search_path', { record: times, tables: true, ours: false }, /search_path/],
  ])('says what to do for %s', async (_name, state, sentence) => {
    await expect(count(state)).rejects.toThrow(sentence);
  });
});
