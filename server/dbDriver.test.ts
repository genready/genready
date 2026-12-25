import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { build } from 'esbuild';
import { ESLint } from 'eslint';
import { pickDriver } from './dbDriver';

const ROOT = path.resolve(import.meta.dirname, '..');
// Made-up names. The parameters are the ones that Neon puts in its addresses.
const NEON_URL =
  'postgresql://owner:made-up-pw@ep-made-up-000.eu-central-1.aws.neon.tech/app?sslmode=require&channel_binding=require';
const PG_URL = 'postgresql://owner:made-up-pw@db.invalid:5432/app';

describe('pickDriver', () => {
  it.each([
    ['a Neon address with its usual parameters', NEON_URL],
    ['the pooler host', NEON_URL.replace('ep-made-up-000', 'ep-made-up-000-pooler')],
    ['a host in capitals', 'postgres://u:p@EP-X.EU-CENTRAL-1.AWS.NEON.TECH/app'],
    ['a dot at the end of the host', 'postgres://u:p@ep-x.eu-central-1.aws.neon.tech./app'],
    ['a port', 'postgres://u:p@ep-x.eu-central-1.aws.neon.tech:5432/app'],
    ['special characters in the password', 'postgres://u:p%40 w!$@ep-x.aws.neon.tech/app'],
    ['a host parameter', 'postgresql:///app?host=ep-x.aws.neon.tech'],
  ])('takes neon for %s', (_name, url) => {
    expect(pickDriver(url)).toBe('neon');
  });

  it.each([
    ['the compose service', 'postgresql://genready:pw@db:5432/genready'],
    ['localhost', 'postgres://postgres:pw@localhost/genready'],
    ['an IPv6 address', 'postgres://postgres:pw@[::1]:5432/genready'],
    ['a host that only contains the name', 'postgres://u:p@neon.tech.evil.example/app'],
    ['a host that only ends with the letters', 'postgres://u:p@notneon.tech/app'],
    ['the bare domain', 'postgres://u:p@neon.tech/app'],
    ['the name in the password', 'postgres://u:x.neon.tech@db/app'],
    ['the name in the database', 'postgres://u:p@db/x.neon.tech'],
    ['the name in a parameter', 'postgres://u:p@db/app?application_name=x.neon.tech'],
    ['a socket folder', 'postgresql:///app?host=/var/run/postgresql'],
    ['a socket folder with a password', 'postgres://u:p@/app?host=/var/run/postgresql'],
    ['a host parameter', 'postgresql:///app?host=db.internal'],
    ['a host parameter next to a host', 'postgres://u:p@db/app?host=x.neon.tech'],
  ])('takes pg for %s', (_name, url) => {
    expect(pickDriver(url)).toBe('pg');
  });

  // Without the check `pg` takes "base" or "localhost" as the host of the first ones.
  it.each([
    ['no scheme', 'owner:made-up-pw@db.invalid/app'],
    ['double quotes', `"${PG_URL}"`],
    ['single quotes', `'${NEON_URL}'`],
    ['another scheme', 'mysql://owner:made-up-pw@db.invalid/app'],
    ['a folder', '/var/run/made-up-pw app'],
    ['only the scheme name', 'postgres:owner:made-up-pw@db.invalid/app'],
    ['a # in the password', 'postgres://owner:made-up-pw#1@db.invalid/app'],
    ['two ports', 'postgres://owner:made-up-pw@db.invalid:1:2/app'],
  ])('refuses an address with %s in one sentence that does not show it', (_name, url) => {
    for (const override of [undefined, 'neon', 'pg']) {
      let error: unknown;
      try {
        pickDriver(url, override);
      } catch (err) {
        error = err;
      }
      expect((error as Error).message).toMatch(
        /^DATABASE_URL [^.]*postgresql:\/\/user:password@host:5432\/database[^.]*\.$/,
      );
      expect(inspect(error)).not.toMatch(/made-up-pw|db\.invalid/);
    }
  });

  // A raw \\ in the password is fine for `new URL` with this scheme, but the
  // Neon driver reads the address as an http one, where it ends the host.
  it('refuses a raw backslash in a Neon password, as the driver does', async () => {
    const url = NEON_URL.replace('made-up-pw', 'made\\up');
    expect(URL.canParse(url)).toBe(true);
    const { Client } = await import('@neondatabase/serverless');
    expect(() => new Client({ connectionString: url })).toThrow('Invalid URL');
    expect(() => pickDriver(url)).toThrow(/^DATABASE_URL /);
    expect(pickDriver(url.replace('\\', '%5C'))).toBe('neon');
  });

  // The Neon driver throws an error with the whole address in its `input` field.
  it('refuses an address that the Neon driver cannot read', () => {
    const url = 'postgres://owner:made-up-pw@a%20b/app';
    expect(() => pickDriver(url, 'neon')).toThrow(/^DATABASE_URL /);
  });

  it('lets DATABASE_DRIVER win', () => {
    expect(pickDriver(NEON_URL, 'pg')).toBe('pg');
    expect(pickDriver(PG_URL, 'neon')).toBe('neon');
    expect(pickDriver(PG_URL, ' neon ')).toBe('neon');
  });

  it.each([undefined, '', '   '])('counts %j as not set', (override) => {
    expect(pickDriver(NEON_URL, override)).toBe('neon');
    expect(pickDriver(PG_URL, override)).toBe('pg');
  });

  it('refuses another value, names the two allowed ones and shows no address', () => {
    for (const override of ['postgres', 'NEON', PG_URL]) {
      let message = '';
      try {
        pickDriver(PG_URL, override);
      } catch (err) {
        message = String((err as Error).stack);
      }
      expect(message).toMatch(/DATABASE_DRIVER.*"neon".*"pg"/);
      expect(message).not.toMatch(/made-up-pw|db\.invalid/);
    }
  });
});

/**
 * Prints the adapter, the pool facts and the driver files that Node loaded.
 * The process opens no connection: a pool connects on its first query, and the
 * transaction runs on a fake client. tsx loads a required file past the hook,
 * so the files in the require cache count too.
 */
const TRACE = `import { registerHooks } from 'node:module';
globalThis.__loaded = [];
registerHooks({ load(url, context, next) {
  globalThis.__loaded.push(url);
  return next(url, context);
} });`;
const PROBE = `
const { createRequire } = await import('node:module');
const { sql } = await import('drizzle-orm');
const { db, pool } = m;
const DRIVER = /node_modules\\/((?:@neondatabase\\/serverless|drizzle-orm\\/(?:neon-serverless|node-postgres)|pg)\\/[^?]*)/;
const files = [...globalThis.__loaded, ...Object.keys(createRequire(import.meta.url).cache)];
const loaded = [...new Set(files.map((f) => DRIVER.exec(f)?.[1]).filter(Boolean))];
const real = { connect: pool.connect, query: pool.query };
const transaction = [];
pool.connect = async () => ({
  query: async (q) => (transaction.push((q.text ?? q).trim()), { rows: [] }),
  release: () => transaction.push('release'),
});
pool.query = async (q) => (transaction.push('on the pool: ' + q.text), { rows: [] });
await db.transaction((tx) => tx.execute(sql.raw('select 1')));
await m.testDatabaseConnection();
Object.assign(pool, real);
const firstQueries = [];
await pool.options.onConnect?.({ query: async (q) => firstQueries.push(q) });
const kind = Symbol.for('drizzle:entityKind');
console.log('PROBE' + JSON.stringify({
  adapter: db.constructor[kind],
  sameClient: db.$client === pool,
  options: [pool.options.max, pool.options.min, pool.options.connectionTimeoutMillis,
    pool.options.idleTimeoutMillis, pool.options.allowExitOnIdle, pool.options.keepAlive ?? false],
  counts: [pool.totalCount, pool.idleCount, pool.waitingCount],
  listeners: [pool.listenerCount('error'), pool.listenerCount('connect')],
  sql: db.query.users.findFirst().toSQL().sql.slice(0, 6),
  transaction,
  firstQueries,
  loaded,
}));`;

interface Probe {
  adapter: string;
  sameClient: boolean;
  options: unknown[];
  counts: number[];
  listeners: number[];
  sql: string;
  transaction: string[];
  /** What a new connection sends before anything else. */
  firstQueries: string[];
  loaded: string[];
  /** Everything that the process wrote to its output. */
  output: string;
}

function probe(args: string[], env: Record<string, string>): Probe {
  const out = execFileSync(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(TRACE)}`, ...args],
    {
      cwd: ROOT,
      env: { PATH: process.env.PATH, NODE_ENV: 'production', ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    },
  );
  const line = out.split('\n').find((l) => l.startsWith('PROBE'));
  return { ...(JSON.parse((line as string).slice('PROBE'.length)) as Probe), output: out };
}

const EXPECTED = {
  neon: { url: NEON_URL, adapter: 'NeonServerlessDatabase' },
  pg: { url: PG_URL, adapter: 'NodePgDatabase' },
} as const;

function expectOnly(driver: 'neon' | 'pg', result: Probe): void {
  expect(result).toMatchObject({
    adapter: EXPECTED[driver].adapter,
    sameClient: true,
    // The last one is keepAlive: only a TCP connection needs it.
    options: [20, 2, 10_000, 30_000, true, driver === 'pg'],
    counts: [0, 0, 0],
    listeners: [1, 1],
    sql: 'select',
    transaction: ['begin', 'select 1', 'commit', 'release', 'SELECT 1', 'release'],
    firstQueries: driver === 'pg' ? ["SET TIME ZONE 'UTC'"] : [],
  });
  expect(result.output).toContain(`Database driver: ${driver}`);
  expect(result.output).not.toMatch(/made-up|\.invalid/);
  const neonFiles = result.loaded.filter((f) => /neon/.test(f));
  const pgFiles = result.loaded.filter((f) => !/neon/.test(f));
  expect(driver === 'neon' ? pgFiles : neonFiles).toEqual([]);
  expect((driver === 'neon' ? neonFiles : pgFiles).length).toBeGreaterThan(1);
}

describe('server/db.ts loads only the driver that it uses', () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true });
  });

  const script = `const m = await import(${JSON.stringify(path.join(ROOT, 'server/db.ts'))});${PROBE}`;

  it.each(['neon', 'pg'] as const)('with tsx: %s', { timeout: 60_000 }, (driver) => {
    expectOnly(
      driver,
      probe(['--import', 'tsx', '--input-type=module', '-e', script], {
        DATABASE_URL: EXPECTED[driver].url,
      }),
    );
  });

  it.each(['neon', 'pg'] as const)(
    'in a bundle with the settings of build-server.js: %s',
    { timeout: 60_000 },
    async (driver) => {
      const folder = mkdtempSync(path.join(tmpdir(), 'genready-db-bundle-'));
      folders.push(folder);
      symlinkSync(path.join(ROOT, 'node_modules'), path.join(folder, 'node_modules'));
      await build({
        stdin: {
          contents: `const m = await import('./server/db');${PROBE}`,
          resolveDir: ROOT,
          loader: 'ts',
        },
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        outfile: path.join(folder, 'probe.mjs'),
        logLevel: 'silent',
      });
      const result = probe([path.join(folder, 'probe.mjs')], {
        DATABASE_URL: EXPECTED[driver].url,
      });
      expectOnly(driver, result);
    },
  );

  it.each(['neon', 'pg'] as const)('in vitest: %s', { timeout: 60_000 }, async (driver) => {
    vi.stubEnv('DATABASE_URL', EXPECTED[driver].url);
    vi.stubEnv('DATABASE_DRIVER', '');
    vi.resetModules();
    const warn = vi.fn();
    vi.doMock('./utils/logger', () => ({ dbLogger: { info: vi.fn(), warn, debug: vi.fn() } }));
    try {
      const m = await import('./db');
      expect(m.databaseDriver).toBe(driver);
      expect(m.db).toMatchObject({ $client: m.pool });
      // Node tries every address of "localhost" and gives one error without a message.
      const refused = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' });
      vi.spyOn(m.pool, 'connect').mockRejectedValue(refused);
      expect(await m.testDatabaseConnection()).toBe(false);
      expect(warn).toHaveBeenCalledWith({ err: 'ECONNREFUSED' }, 'Database connection test failed');
    } finally {
      vi.doUnmock('./utils/logger');
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  // esbuild gives a module that is imported in a circle an init function. With
  // a top-level await in server/db.ts every module that needs the database
  // gets an async one, two of those in a circle wait for each other, and the
  // server hangs at start without an error (seen on 2026-12-24).
  it('keeps every module of the server bundle synchronous', { timeout: 60_000 }, async () => {
    const result = await build({
      entryPoints: [path.join(ROOT, 'server/index.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      external: [path.join(ROOT, 'server/vite.ts'), path.join(ROOT, 'server/vite')],
      outdir: tmpdir(),
      write: false,
      logLevel: 'silent',
    });
    const text = result.outputFiles[0].text;
    expect(text).toMatch(/^\s+"server\/db\.ts"\(\) {$/m);
    expect(text.match(/^\s+async "[^"]+"\(\) {$/gm) ?? []).toEqual([]);
  });
});

// The deploy runs `drizzle-kit push` on the production database. drizzle-kit
// has no setting for the driver and takes `pg` when that package is installed.
describe('drizzle-kit uses the driver of the server', () => {
  const NO_NETWORK = `import net from 'node:net';
net.Socket.prototype.connect = function () {
  process.nextTick(() => this.destroy(new Error('No network in this test.')));
  return this;
};`;

  const push = (url: string) =>
    spawnSync(process.execPath, [path.join(ROOT, 'node_modules/drizzle-kit/bin.cjs'), 'push'], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: url,
        NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(NO_NETWORK)}`,
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    });

  it.each([
    ['neon', "Using '@neondatabase/serverless' driver"],
    ['pg', "Using 'pg' driver"],
  ] as const)('%s', { timeout: 60_000 }, (driver, line) => {
    expect(push(EXPECTED[driver].url).stdout.match(/Using '[^']+' driver/g)).toEqual([line]);
  });

  it('stops at a wrong address without showing it', { timeout: 60_000 }, () => {
    const { status, stdout, stderr } = push(`"${PG_URL}"`);
    expect(status).toBeGreaterThan(0);
    expect(stdout + stderr).toContain('DATABASE_URL must look like postgresql://');
    expect(stdout + stderr).not.toMatch(/made-up-pw|db\.invalid/);
  });
});

/**
 * The code reads rows as the Neon driver gives them. Both drivers must turn
 * the same text from Postgres into the same value.
 */
describe('both drivers read a value the same way', () => {
  const VALUES: [name: string, oid: number, text: string][] = [
    ['bool', 16, 't'],
    ['bytea', 17, '\\x6869'],
    ['int8', 20, '9007199254740993'],
    ['int4', 23, '42'],
    ['text', 25, 'text'],
    ['json', 114, '{"a":[1,null]}'],
    ['float8', 701, '1.5'],
    ['int4[]', 1007, '{1,2,NULL}'],
    ['int8[]', 1016, '{9007199254740993}'],
    ['text[]', 1009, '{a,"b,c",NULL,"d\\"e"}'],
    ['varchar[]', 1015, '{a,b}'],
    ['date', 1082, '2026-12-24'],
    ['date[]', 1182, '{2026-12-24}'],
    ['timestamp', 1114, '2026-12-24 10:11:12.345'],
    ['timestamptz', 1184, '2026-12-24 10:11:12.345678+02'],
    ['timestamptz', 1184, 'infinity'],
    ['timestamptz[]', 1185, '{"2026-12-24 10:11:12+00"}'],
    ['interval', 1186, '1 day 02:03:04'],
    ['numeric', 1700, '12.50'],
    ['numeric[]', 1231, '{12.50}'],
    ['uuid', 2950, '3f0c2f0e-0000-4000-8000-000000000000'],
    ['uuid[]', 2951, '{3f0c2f0e-0000-4000-8000-000000000000}'],
    ['jsonb', 3802, '{"a":"b"}'],
    ['jsonb[]', 3807, '{"{\\"a\\":1}"}'],
  ];

  it.each(VALUES)('%s (%i): %s', async (_name, oid, text) => {
    const neon = await import('@neondatabase/serverless');
    const pg = await import('pg');
    const read = (types: { getTypeParser: unknown }) =>
      (types.getTypeParser as (oid: number, format: string) => (value: string) => unknown)(
        oid,
        'text',
      )(text);
    expect(read(pg.types)).toEqual(read(neon.types));
  });
});

// `pg` reads the address itself. A new major version plans to skip the
// certificate check for `require`: this test must fail then.
describe('pg follows the sslmode of the address', () => {
  it.each([
    ['', false],
    ['?sslmode=disable', false],
    ['?sslmode=require', {}],
    ['?sslmode=verify-full', {}],
    ['?sslmode=no-verify', { rejectUnauthorized: false }],
  ])('%j', async (query, ssl) => {
    vi.stubEnv('PGSSLMODE', undefined);
    const { Client } = await import('pg');
    const client = new Client({ connectionString: PG_URL + query });
    vi.unstubAllEnvs();
    expect(
      (client as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl,
    ).toEqual(ssl);
  });
});

describe('the lint rule keeps driver packages out of other files', () => {
  const eslint = new ESLint({ cwd: ROOT });
  const errors = async (code: string) => {
    const [result] = await eslint.lintText(code, {
      filePath: path.join(ROOT, 'server/example.ts'),
    });
    return result.messages.filter((m) => m.ruleId?.startsWith('no-restricted-'));
  };

  it.each([
    "import { Pool } from '@neondatabase/serverless';",
    "import type { Pool } from 'pg';",
    "import { drizzle } from 'drizzle-orm/neon-serverless';",
    "import { drizzle } from 'drizzle-orm/neon-http';",
    "import { drizzle } from 'drizzle-orm/postgres-js';",
    "import { migrate } from 'drizzle-orm/node-postgres/migrator';",
    "export const load = () => import('pg');",
    "export type P = import('pg').Pool;",
    "export const pg = require('pg');",
    "export const { drizzle } = require('drizzle-orm/neon-http');",
  ])('stops %s', { timeout: 60_000 }, async (code) => {
    expect(await errors(code)).toMatchObject([{ severity: 2 }]);
  });

  it.each([
    "import { sql } from 'drizzle-orm';",
    "import { pgTable } from 'drizzle-orm/pg-core';",
    "export const fs = require('fs');",
  ])('allows %s', { timeout: 60_000 }, async (code) => {
    expect(await errors(code)).toEqual([]);
  });
});
