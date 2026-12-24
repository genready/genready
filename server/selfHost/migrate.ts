/**
 * Creates and updates the tables of a self-hosted copy at start. The cloud
 * never runs this: its deploy uses `drizzle-kit push`.
 *
 * This is the migrator of drizzle with two differences. Everything runs in one
 * transaction that also holds the lock, because a pooler address does not keep
 * a session lock. And an update counts as missing when its own time is not in
 * the record, not when it is older than the newest one: two pull requests can
 * be merged in the other order. The record table is the one of drizzle.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator';
import type { Pool, PoolClient } from '../dbTypes';

const WAIT_MS = 60_000;
const RETRY_MS = 1_000;
const RECORD = 'drizzle.__drizzle_migrations';
const ISSUES = 'https://github.com/genready/genready/issues';

/** Its message is written for the user and never holds the address or the password. */
class StartError extends Error {}

const EXISTING_TABLES =
  'The database in DATABASE_URL already has tables or a migration record that GenReady did not make at its start, for example from "npm run db:push" or from another program. Nothing was changed. Create a new, empty database, put its address in DATABASE_URL and start GenReady again. Keep the old database: your data is still in it.';
const NEWER_VERSION =
  'The database was updated by a newer version of GenReady. Nothing was changed. Start that version or a newer one. To go back to this version, restore a backup from before the update.';

/** Errors that do not go away while the server waits. */
const REFUSED: Record<string, string> = {
  '28P01':
    'The database refused the user name or password in DATABASE_URL. Correct them and start GenReady again. With Docker Compose the password is the one from the first start: a later change in .env does not change it in the database.',
  '28000':
    'The database refused the connection. Check the user name in DATABASE_URL, add ?sslmode=require to the address if your provider asks for an encrypted connection, and start GenReady again.',
  '3D000':
    'The database that DATABASE_URL names does not exist. Create it or correct the name, then start GenReady again.',
};

/** The code of an error, only when it looks like one (ECONNREFUSED, 42501). */
function codeOf(err: unknown): string {
  const code = String((err as { code?: unknown } | null)?.code ?? '');
  return /^[A-Z0-9_]{4,40}$/.test(code) ? code : '';
}

/** `dist/index.js` and `server/selfHost/migrate.ts` are at different depths. */
function findFolder(): string {
  const folders = ['../migrations/selfhost', '../../migrations/selfhost'].map((folder) =>
    fileURLToPath(new URL(folder, import.meta.url)),
  );
  return folders.find((folder) => existsSync(folder)) ?? folders[0];
}

function readUpdates(folder: string): MigrationMeta[] {
  try {
    return readMigrationFiles({ migrationsFolder: folder });
  } catch {
    throw new StartError(
      'The folder migrations/selfhost is missing or not complete. It must be next to the folder dist. Install this version of GenReady again.',
    );
  }
}

/** Waits until the database answers a query. Docker can start both at the same time. */
async function connect(pool: Pool): Promise<PoolClient> {
  const deadline = Date.now() + WAIT_MS;
  for (let attempt = 1; ; attempt++) {
    let client: PoolClient | undefined;
    try {
      client = await pool.connect();
      // A pooler accepts a connection also when the database behind it is down.
      await client.query('SELECT 1');
      return client;
    } catch (err) {
      client?.release(true);
      const code = codeOf(err);
      if (REFUSED[code]) throw new StartError(`${REFUSED[code]} (${code})`);
      if (Date.now() + RETRY_MS > deadline) {
        throw new StartError(
          `The database did not answer within ${WAIT_MS / 1000} seconds${code && ` (${code})`}. Check that it runs and that DATABASE_URL has the right host and port, then start GenReady again.`,
        );
      }
      if (attempt === 1) console.log('Waiting for the database, 60 seconds at most.');
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

/** The times of the updates that the database has. Drizzle uses them as the key. */
async function appliedUpdates(client: PoolClient): Promise<Set<number>> {
  const { rows } = await client.query(`SELECT to_regclass('${RECORD}') IS NOT NULL AS found`);
  if (!rows[0]?.found) return new Set();
  const record = await client.query(`SELECT created_at FROM ${RECORD}`);
  return new Set(record.rows.map((row: { created_at: unknown }) => Number(row.created_at)));
}

async function applyMissing(client: PoolClient, updates: MigrationMeta[]): Promise<number> {
  const applied = await appliedUpdates(client);
  const known = new Set(updates.map((update) => update.folderMillis));
  if (applied.size > 0) {
    // Every version has the baseline, so a record without it is not ours.
    if (!applied.has(updates[0].folderMillis)) throw new StartError(EXISTING_TABLES);
    if ([...applied].some((time) => !known.has(time))) throw new StartError(NEWER_VERSION);
  }
  const missing = updates.filter((update) => !applied.has(update.folderMillis));
  if (missing.length === 0) return 0;

  await client.query('CREATE SCHEMA IF NOT EXISTS drizzle');
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${RECORD} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
  );
  try {
    for (const update of missing) {
      for (const statement of update.sql) await client.query(statement);
      await client.query(`INSERT INTO ${RECORD} (hash, created_at) VALUES ($1, $2)`, [
        update.hash,
        update.folderMillis,
      ]);
    }
  } catch (err) {
    // "already exists" in a database without a record: the tables are not ours.
    if (applied.size === 0 && ['42P07', '42710'].includes(codeOf(err))) {
      throw new StartError(EXISTING_TABLES);
    }
    throw err;
  }
  return missing.length;
}

/** One sentence for the user. An unknown error can hold the address, so its text stays out. */
function explain(err: unknown): StartError {
  if (err instanceof StartError) return err;
  const code = codeOf(err);
  if (code === '42501') {
    return new StartError(
      'The database user in DATABASE_URL may not create tables. Make this user the owner of the database, then start GenReady again. (42501)',
    );
  }
  if (code === '55P03') {
    return new StartError(
      'Another program keeps the database locked, for example a second copy of GenReady that updates it. Nothing was changed. Wait until it is done or stop it, then start GenReady again. (55P03)',
    );
  }
  // Only an error that Postgres sent has a severity. Classes 08 and 57 mean
  // that the connection or the database stopped.
  if (!(err as { severity?: unknown } | null)?.severity || /^(08|57P)/.test(code)) {
    return new StartError(
      `The connection to the database broke during the update${code && ` (${code})`}. Check that the database runs, then start GenReady again. An update that was not complete is undone.`,
    );
  }
  return new StartError(
    `The update of the database failed and was undone: ${(err as Error).message} (${code}). Your data did not change. Start the version of GenReady that you had before, and report this text at ${ISSUES}.`,
  );
}

/**
 * Brings the tables to this version, or throws an error whose message tells
 * the user what to do. `folder` is only for the tests.
 */
export async function migrateSelfHost(pool: Pool, { folder = findFolder() } = {}): Promise<void> {
  const updates = readUpdates(folder);
  const client = await connect(pool);
  // A connection that breaks also sends this event. Without a listener Node
  // prints a stack trace. The query that runs gets the same error.
  client.on('error', () => {});
  try {
    // Read committed: the second of two copies must see what the first one did.
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query(`SET LOCAL lock_timeout = '60s'`);
    // The files name tables without a schema.
    await client.query('SET LOCAL search_path = public');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('genready_selfhost_migrate'))`);
    const count = await applyMissing(client, updates);
    await client.query('COMMIT');
    console.log(`The database is ready (new updates: ${count}).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release(true);
    throw explain(err);
  }
  client.release();
}
