import { afterEach, beforeEach, describe, expect, it, vi, type TestContext } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { build } from 'esbuild';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import type { Pool } from '../dbTypes';
import { DB_TESTS } from '../tests/helpers/aiTrackingDb';
import {
  createTempDatabase,
  onServer as runOnServer,
  TEMP_DATABASE_PREFIX,
  type TempDatabase,
} from '../tests/helpers/tempDatabase';
import { countMissingUpdates, migrateSelfHost } from './migrate';

/**
 * The tables of a self-hosted copy on a real Postgres. Runs only with
 * WP_DB_TESTS=1. Each test makes its own database on the server of
 * DATABASE_URL and deletes it. The database that DATABASE_URL names is never
 * changed. The pools come from server/db.ts, so DATABASE_DRIVER picks the
 * driver as it does for the server.
 */
const ROOT = path.resolve(import.meta.dirname, '../..');
const BASELINE = path.join(ROOT, 'migrations/selfhost');
/** The updates in the folder: the baseline and each update since. */
const SHIPPED = readMigrationFiles({ migrationsFolder: BASELINE }).length;
const TIMEOUT_MS = 180_000;
const RECORD = 'drizzle.__drizzle_migrations';

const EXISTING_TABLES =
  /already has tables .* Nothing was changed\. .*complete backup, with the schema "drizzle", into a new, empty database.*keep that database.*Set DATABASE_URL to its address \(with Docker Compose: in docker-compose\.yml, if the file sets it there, else in \.env\)/;
const NEWER_VERSION =
  /newer version of GenReady\. Nothing was changed\. .*into a new, empty database.*Set DATABASE_URL to its address \(with Docker Compose: in docker-compose\.yml/;

describe.skipIf(!DB_TESTS)('migrateSelfHost on a real database', { timeout: TIMEOUT_MS }, () => {
  const serverUrl = process.env.DATABASE_URL ?? '';
  let databases: TempDatabase[] = [];
  let pools: Pool[] = [];
  let folders: string[] = [];
  let servers: { child: ChildProcess; exited: Promise<unknown> }[] = [];
  let roles: string[] = [];
  let database: TempDatabase;

  /** A pool of its own on the temporary database, made by server/db.ts. */
  async function openDb(url = database.url) {
    vi.stubEnv('DATABASE_URL', url);
    vi.resetModules();
    const m = await import('../db');
    pools.push(m.pool);
    return m;
  }
  const openPool = async (url?: string) => (await openDb(url)).pool;

  const onServer = (sql: string) => runOnServer(serverUrl, sql);

  /**
   * A second user on the server, with the address of the temporary database.
   * Users belong to the whole server, so afterEach deletes it. Some servers
   * do not let the user of DATABASE_URL make users: the test says so and skips.
   */
  async function makeRole(ctx: TestContext): Promise<{ name: string; url: string }> {
    const name = `${TEMP_DATABASE_PREFIX}role_${randomBytes(6).toString('hex')}`;
    const password = randomBytes(12).toString('hex');
    try {
      await onServer(`CREATE ROLE "${name}" LOGIN PASSWORD '${password}'`);
    } catch (err) {
      if ((err as { code?: string }).code !== '42501') throw err;
      const note = 'skipped: the user of DATABASE_URL may not create a second user on this server';
      console.warn(note);
      ctx.skip(note);
    }
    roles.push(name);
    const url = new URL(database.url);
    url.username = name;
    url.password = password;
    return { name, url: url.href };
  }

  function tempFolder(): string {
    const folder = mkdtempSync(path.join(tmpdir(), 'genready-migrate-'));
    folders.push(folder);
    return folder;
  }

  /** The baseline and later updates, as a newer version of GenReady has them. */
  function newerFolder(...updates: { sql: string; when?: number }[]): string {
    const folder = tempFolder();
    cpSync(BASELINE, folder, { recursive: true });
    const file = path.join(folder, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(file, 'utf8'));
    for (const [i, { sql, when }] of updates.entries()) {
      const tag = `9${i}_later`;
      const last = journal.entries.at(-1);
      journal.entries.push({ ...last, idx: last.idx + 1, tag, when: when ?? last.when + 1000 });
      writeFileSync(path.join(folder, `${tag}.sql`), sql);
    }
    writeFileSync(file, JSON.stringify(journal));
    return folder;
  }

  const rows = async (pool: Pool, sql: string) => (await pool.query(sql)).rows;
  /** Every table, index and sequence with its file on disk, and the record. */
  const state = async (pool: Pool) => ({
    objects: await rows(
      pool,
      `SELECT c.oid, c.relname, c.relfilenode FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('public', 'drizzle') ORDER BY c.oid`,
    ),
    record: await rows(pool, `SELECT * FROM ${RECORD} ORDER BY id`),
  });
  const tableNames = async (pool: Pool): Promise<string[]> =>
    (
      await rows(pool, `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)
    ).map((r: { tablename: string }) => r.tablename);
  const hasRecordSchema = async (pool: Pool) =>
    (await rows(pool, `SELECT 1 FROM pg_namespace WHERE nspname = 'drizzle'`)).length > 0;

  const baselineSql = readFileSync(path.join(BASELINE, '0000_baseline.sql'), 'utf8');
  /** The tables of the baseline and of each update since. */
  const shippedTables = readMigrationFiles({ migrationsFolder: BASELINE })
    .flatMap((file) => file.sql)
    .flatMap((sql) => [...sql.matchAll(/^\s*CREATE TABLE "([^"]+)"/gm)])
    .map((m) => m[1])
    .sort();

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    database = await createTempDatabase(serverUrl);
    databases.push(database);
  }, TIMEOUT_MS);

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    // Also after a test that failed or took too long.
    for (const { child } of servers) child.kill('SIGKILL');
    await Promise.all(servers.map((server) => server.exited));
    await Promise.allSettled(pools.map((pool) => pool.end()));
    const dropped = await Promise.allSettled(databases.map((d) => d.drop()));
    // After the databases: a user that has rights in a database cannot be dropped.
    const droppedRoles = await Promise.allSettled(
      roles.map((role) => onServer(`DROP ROLE IF EXISTS "${role}"`)),
    );
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
    [databases, pools, folders, servers, roles] = [[], [], [], [], []];
    expect([...dropped, ...droppedRoles].filter((d) => d.status === 'rejected')).toEqual([]);
  }, TIMEOUT_MS);

  it('gives an empty database every table and the record of drizzle', async () => {
    const pool = await openPool();
    await migrateSelfHost(pool);
    expect(shippedTables.length).toBeGreaterThan(50);
    expect(await tableNames(pool)).toEqual(shippedTables);
    const files = readMigrationFiles({ migrationsFolder: BASELINE });
    const { record } = await state(pool);
    expect(record).toEqual(
      files.map((f, i) => ({ id: i + 1, hash: f.hash, created_at: String(f.folderMillis) })),
    );
  });

  it('changes nothing in the second run, and keeps the data', async () => {
    const pool = await openPool();
    await migrateSelfHost(pool);
    await pool.query(`INSERT INTO ai_prompts (name, description, prompt) VALUES ('mine', '', '')`);
    const before = await state(pool);
    await migrateSelfHost(pool);
    expect(await state(pool)).toEqual(before);
    expect(await rows(pool, 'SELECT name FROM ai_prompts')).toEqual([{ name: 'mine' }]);
  });

  it('counts the missing updates for the setup check, and changes nothing', async () => {
    const pool = await openPool();
    const all = readMigrationFiles({ migrationsFolder: BASELINE }).length;
    expect(await countMissingUpdates(pool)).toBe(all);
    expect(await tableNames(pool)).toEqual([]);
    expect(await hasRecordSchema(pool)).toBe(false);
    await migrateSelfHost(pool);
    expect(await countMissingUpdates(pool)).toBe(0);
    const folder = newerFolder({ sql: 'CREATE TABLE later (id integer)' });
    expect(await countMissingUpdates(pool, { folder })).toBe(1);
  });

  it('lets two copies start at the same time', async () => {
    const [first, second] = [await openPool(), await openPool()];
    expect(first).not.toBe(second);
    await Promise.all([migrateSelfHost(first), migrateSelfHost(second)]);
    expect(await tableNames(first)).toEqual(shippedTables);
    expect((await state(first)).record).toHaveLength(SHIPPED);
  });

  it('applies only the updates that are missing, also one with an older date', async () => {
    const pool = await openPool();
    const base = readMigrationFiles({ migrationsFolder: BASELINE })[0].folderMillis;
    const second = { sql: 'ALTER TABLE users ADD COLUMN second_update int', when: base + 2000 };
    // Two pull requests: the one with the older date was merged later.
    const late = { sql: 'ALTER TABLE users ADD COLUMN late_update int', when: base + 1000 };
    await migrateSelfHost(pool);
    await pool.query(`INSERT INTO ai_prompts (name, description, prompt) VALUES ('mine', '', '')`);
    await migrateSelfHost(pool, { folder: newerFolder(second) });
    await migrateSelfHost(pool, { folder: newerFolder(second, late) });
    expect(
      await rows(
        pool,
        `SELECT attname FROM pg_attribute
         WHERE attrelid = 'users'::regclass AND attname LIKE '%_update' ORDER BY attnum`,
      ),
    ).toEqual([{ attname: 'second_update' }, { attname: 'late_update' }]);
    expect((await state(pool)).record).toHaveLength(SHIPPED + 2);
    expect(await rows(pool, 'SELECT name FROM ai_prompts')).toEqual([{ name: 'mine' }]);
  });

  it('leaves nothing to do for the migrator of drizzle', async () => {
    const m = await openDb();
    await migrateSelfHost(m.pool);
    const before = await state(m.pool);
    const { dialect, session } = m.db as unknown as {
      dialect: { migrate(files: unknown, session: unknown, config: unknown): Promise<void> };
      session: unknown;
    };
    await dialect.migrate(readMigrationFiles({ migrationsFolder: BASELINE }), session, {
      migrationsFolder: BASELINE,
    });
    expect(await state(m.pool)).toEqual(before);
  });

  it('stops at tables that `db:push` made, and does not touch them', async () => {
    const pool = await openPool();
    await pool.query(baselineSql);
    await pool.query(`INSERT INTO ai_prompts (name, description, prompt) VALUES ('mine', '', '')`);
    await expect(migrateSelfHost(pool)).rejects.toThrow(EXISTING_TABLES);
    expect(await hasRecordSchema(pool)).toBe(false);
    expect(await rows(pool, 'SELECT name FROM ai_prompts')).toEqual([{ name: 'mine' }]);
  });

  it('stops at one table of another program with the same name', async () => {
    const pool = await openPool();
    await pool.query('CREATE TABLE users (id int)');
    await expect(migrateSelfHost(pool)).rejects.toThrow(EXISTING_TABLES);
    expect(await tableNames(pool)).toEqual(['users']);
    expect(await hasRecordSchema(pool)).toBe(false);
  });

  it('stops at a migration record that is not from GenReady', async () => {
    const pool = await openPool();
    await pool.query(`CREATE SCHEMA drizzle`);
    await pool.query(`CREATE TABLE ${RECORD} (id serial, hash text NOT NULL, created_at bigint)`);
    await pool.query(`INSERT INTO ${RECORD} (hash, created_at) VALUES ('other', 1774093704110)`);
    await expect(migrateSelfHost(pool)).rejects.toThrow(EXISTING_TABLES);
    expect(await tableNames(pool)).toEqual([]);
  });

  // The time of the row is newer than every update of this version.
  it('says the same when that record is newer than GenReady', async () => {
    const pool = await openPool();
    await pool.query(`CREATE SCHEMA drizzle`);
    await pool.query(`CREATE TABLE ${RECORD} (id serial, hash text NOT NULL, created_at bigint)`);
    await pool.query(`INSERT INTO ${RECORD} (hash, created_at) VALUES ('other', 9999999999999)`);
    await expect(migrateSelfHost(pool)).rejects.toThrow(EXISTING_TABLES);
  });

  it('stops at a backup that was restored without the record', async () => {
    const pool = await openPool();
    await migrateSelfHost(pool);
    await pool.query('DROP SCHEMA drizzle CASCADE');
    await expect(migrateSelfHost(pool)).rejects.toThrow(EXISTING_TABLES);
    expect(await tableNames(pool)).toEqual(shippedTables);
  });

  it('accepts tables, views and schemas that GenReady does not use', async () => {
    const pool = await openPool();
    await pool.query('CREATE TABLE spatial_ref_sys (srid int)');
    await pool.query('CREATE VIEW pg_stat_statements AS SELECT 1 AS calls');
    await pool.query('CREATE SCHEMA auth');
    await pool.query('CREATE TABLE auth.users (id int)');
    // The migrator of drizzle leaves an empty record when it stops half-way.
    await pool.query('CREATE SCHEMA drizzle');
    await pool.query(`CREATE TABLE ${RECORD} (id serial, hash text NOT NULL, created_at bigint)`);
    await migrateSelfHost(pool);
    expect(await tableNames(pool)).toEqual([...shippedTables, 'spatial_ref_sys'].sort());
  });

  it('stops an older version on a newer database', async () => {
    const pool = await openPool();
    await migrateSelfHost(pool, {
      folder: newerFolder({ sql: 'ALTER TABLE users ADD COLUMN later int' }),
    });
    const before = await state(pool);
    await expect(migrateSelfHost(pool)).rejects.toThrow(NEWER_VERSION);
    expect(await state(pool)).toEqual(before);
  });

  const BROKEN = `CREATE TABLE half_done (id int);
--> statement-breakpoint
ALTER TABLE no_such_table ADD COLUMN x int;`;

  it('leaves nothing behind when an update fails on an empty database', async () => {
    const pool = await openPool();
    await expect(migrateSelfHost(pool, { folder: newerFolder({ sql: BROKEN }) })).rejects.toThrow(
      /update "90_later" failed at statement 2 \(42P01: relation "no_such_table" does not exist\)/,
    );
    expect(await tableNames(pool)).toEqual([]);
    expect(await hasRecordSchema(pool)).toBe(false);
    // The next version repairs the update: the same database still works.
    await migrateSelfHost(pool);
    expect(await tableNames(pool)).toEqual(shippedTables);
  });

  // People post this sentence on a public page.
  it('does not print the data of a row when an update fails', async () => {
    const pool = await openPool();
    await migrateSelfHost(pool);
    await pool.query(
      `INSERT INTO ai_prompts (name, description, prompt) VALUES ('jane@example.com', '', '')`,
    );
    const sql = 'ALTER TABLE ai_prompts ALTER COLUMN name TYPE integer USING name::integer';
    const error = await migrateSelfHost(pool, { folder: newerFolder({ sql }) }).catch((e) => e);
    expect(error.message).toMatch(/update "90_later" failed at statement 1 \(22P02\)/);
    expect(inspect(error)).not.toContain('jane');
  });

  it('ignores the time limits of the database during an update', async () => {
    await database.set(`statement_timeout = '400ms'`);
    await database.set(`idle_in_transaction_session_timeout = '30s'`);
    const pool = await openPool();
    expect(await rows(pool, 'SHOW statement_timeout')).toEqual([{ statement_timeout: '400ms' }]);
    await migrateSelfHost(pool, { folder: newerFolder({ sql: 'SELECT pg_sleep(1)' }) });
    expect((await state(pool)).record).toHaveLength(SHIPPED + 1);
    expect(await rows(pool, 'SHOW statement_timeout')).toEqual([{ statement_timeout: '400ms' }]);
  });

  it('names a database that is read-only', async () => {
    await database.set('default_transaction_read_only = on');
    await expect(migrateSelfHost(await openPool())).rejects.toThrow(/read-only.*\(25006\)/);
  });

  it('names a database without the schema public', async () => {
    const pool = await openPool();
    await pool.query('DROP SCHEMA public');
    await expect(migrateSelfHost(pool)).rejects.toThrow(/no schema "public".*\(3F000\)/);
    expect(await hasRecordSchema(pool)).toBe(false);
  });

  it.each(['elsewhere', 'elsewhere, public'])(
    'stops when the search_path %s does not lead to our tables',
    async (searchPath) => {
      await database.set(`search_path = ${searchPath}`);
      const pool = await openPool();
      await pool.query('CREATE SCHEMA elsewhere');
      await pool.query('CREATE TABLE elsewhere.users (id int)');
      await expect(migrateSelfHost(pool)).rejects.toThrow(/search_path/);
    },
  );

  const NO_RIGHTS =
    /does not have the rights for this update\. Nothing was changed\..*right to create schemas and tables.*own the tables that GenReady made.*\(42501\)/;

  it('names the missing rights of a user that may not create tables', async (ctx) => {
    const role = await makeRole(ctx);
    await expect(migrateSelfHost(await openPool(role.url))).rejects.toThrow(NO_RIGHTS);
    const pool = await openPool();
    expect(await tableNames(pool)).toEqual([]);
    expect(await hasRecordSchema(pool)).toBe(false);
  });

  it('names the missing rights of a user that does not own the tables', async (ctx) => {
    const role = await makeRole(ctx);
    const owner = await openPool();
    await migrateSelfHost(owner);
    // Every right except the ownership: after a restore as another user the tables look like this.
    await owner.query(`GRANT CREATE ON DATABASE "${database.name}" TO "${role.name}"`);
    for (const schema of ['public', 'drizzle']) {
      await owner.query(`GRANT ALL ON SCHEMA ${schema} TO "${role.name}"`);
      await owner.query(`GRANT ALL ON ALL TABLES IN SCHEMA ${schema} TO "${role.name}"`);
      await owner.query(`GRANT ALL ON ALL SEQUENCES IN SCHEMA ${schema} TO "${role.name}"`);
    }
    const before = await state(owner);
    const folder = newerFolder({ sql: 'ALTER TABLE users ADD COLUMN later_column int' });
    await expect(migrateSelfHost(await openPool(role.url), { folder })).rejects.toThrow(NO_RIGHTS);
    expect(await state(owner)).toEqual(before);
    expect(
      await rows(
        owner,
        `SELECT 1 FROM information_schema.columns WHERE column_name = 'later_column'`,
      ),
    ).toEqual([]);
  });

  it('keeps the old state when an update fails or its connection breaks', async () => {
    const pool = await openPool();
    await migrateSelfHost(pool);
    const before = await state(pool);
    await expect(migrateSelfHost(pool, { folder: newerFolder({ sql: BROKEN }) })).rejects.toThrow(
      /update "90_later" failed at statement 2/,
    );
    const killed = `CREATE TABLE half_done (id int);
--> statement-breakpoint
SELECT pg_terminate_backend(pg_backend_pid());`;
    await expect(migrateSelfHost(pool, { folder: newerFolder({ sql: killed }) })).rejects.toThrow(
      /connection to the database broke/,
    );
    expect(await state(pool)).toEqual(before);
  });

  /** Starts the bundle of the server, as the Docker image does. */
  async function startServer(env: Record<string, string>) {
    const app = tempFolder();
    mkdirSync(path.join(app, 'dist/public'), { recursive: true });
    writeFileSync(path.join(app, 'dist/public/index.html'), '<div id="root"></div>');
    writeFileSync(path.join(app, 'package.json'), '{"type":"module"}');
    symlinkSync(path.join(ROOT, 'node_modules'), path.join(app, 'node_modules'));
    cpSync(BASELINE, path.join(app, 'migrations/selfhost'), { recursive: true });
    await build({
      entryPoints: [path.join(ROOT, 'server/index.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      external: [path.join(ROOT, 'server/vite.ts'), path.join(ROOT, 'server/vite')],
      outdir: path.join(app, 'dist'),
      logLevel: 'silent',
    });
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
      });
    });
    const child = spawn(process.execPath, ['dist/index.js'], {
      cwd: app,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: String(port),
        DATABASE_URL: database.url,
        DATABASE_DRIVER: process.env.DATABASE_DRIVER ?? '',
        JWT_SECRET: 'x'.repeat(40),
        SESSION_SECRET: 'x'.repeat(40),
        CSRF_SECRET: 'x'.repeat(40),
        // Not the host of the database: a test checks that the log never names that one.
        APP_BASE_URL: `http://app.test:${port}`,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      // For a test that timed out before it came here.
      timeout: TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    const exited = new Promise<number | null>((resolve) => child.once('close', resolve));
    servers.push({ child, exited });
    const ready = new Promise<void>((resolve) => {
      child.stdout.on('data', () => output.includes('Server fully initialized') && resolve());
    });
    await Promise.race([ready, exited]);
    return {
      output: () => output,
      health: async () => (await fetch(`http://127.0.0.1:${port}/health`)).status,
      exited,
    };
  }

  it('gives a new self-hosted copy its tables, then the prompts, then the port', async () => {
    const server = await startServer({ SELF_HOSTED: '1' });
    const at = (text: string) => {
      expect(server.output()).toContain(text);
      return server.output().indexOf(text);
    };
    expect(at('The database is ready')).toBeLessThan(at('Server listening on port'));
    expect(at('Server listening on port')).toBeLessThan(at('Created default tone_analysis'));
    // Nothing read a table that did not exist yet.
    expect(server.output()).not.toMatch(/does not exist|Failed to load/);
    expect(await server.health()).toBe(200);
    const pool = await openPool();
    expect(await tableNames(pool)).toEqual(shippedTables);
    expect(await rows(pool, 'SELECT count(*)::int AS n FROM ai_prompts')).toEqual([{ n: 4 }]);
  });

  it('never makes a table with the switch off', async () => {
    const server = await startServer({ SELF_HOSTED: '0' });
    expect(await server.health()).toBe(200);
    const pool = await openPool();
    expect(await tableNames(pool)).toEqual([]);
    expect(await hasRecordSchema(pool)).toBe(false);
  });

  it('ends with exit code 1 and one sentence when it cannot start', async () => {
    const url = new URL(database.url);
    url.pathname += '_missing';
    const server = await startServer({ SELF_HOSTED: '1', DATABASE_URL: url.href });
    expect(await server.exited).toBe(1);
    expect(server.output()).toMatch(
      /^GenReady cannot start\. GenReady could not connect to the database: .*3D000/m,
    );
    expect(server.output()).not.toMatch(/^\s+at |listening on port/m);
    for (const secret of [url.password, url.hostname].filter(Boolean)) {
      expect(server.output()).not.toContain(secret);
    }
  });
});
