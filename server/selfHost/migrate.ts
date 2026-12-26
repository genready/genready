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
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator';
import type { Pool, PoolClient } from '../dbTypes';
import {
  codeOf,
  connectProblem,
  EXISTING_TABLES,
  FILES_MISSING,
  NEWER_VERSION,
  OTHER_SEARCH_PATH,
  StartError,
  StatementError,
  updateProblem,
} from './startErrors';

const WAIT_MS = 60_000;
const RETRY_MS = 1_000;
const RECORD = 'drizzle.__drizzle_migrations';

/** `dist/index.js` and `server/selfHost/migrate.ts` are at different depths. */
function findFolder(): string {
  const folders = ['../migrations/selfhost', '../../migrations/selfhost'].map((folder) =>
    fileURLToPath(new URL(folder, import.meta.url)),
  );
  return folders.find((folder) => existsSync(folder)) ?? folders[0];
}

type Update = MigrationMeta & { name: string };

function readUpdates(folder: string): Update[] {
  try {
    const journal = JSON.parse(readFileSync(path.join(folder, 'meta/_journal.json'), 'utf8'));
    // Drizzle gives the files in the order of the journal, without their names.
    return readMigrationFiles({ migrationsFolder: folder }).map((update, i) => ({
      ...update,
      name: journal.entries[i].tag,
    }));
  } catch {
    throw new StartError(FILES_MISSING);
  }
}

/** Waits until the database answers a query. Docker can start both at the same time. */
async function connect(pool: Pool): Promise<PoolClient> {
  const deadline = Date.now() + WAIT_MS;
  for (let attempt = 1; ; attempt++) {
    let client: PoolClient | undefined;
    try {
      client = await pool.connect();
      // A connection that breaks also sends this event. Without a listener Node
      // prints a stack trace. The query that runs gets the same error.
      client.on('error', () => {});
      // A pooler accepts a connection also when the database behind it is down.
      await client.query('SELECT 1');
      return client;
    } catch (err) {
      client?.release(true);
      const { wait, error } = connectProblem(err);
      if (!wait || Date.now() + RETRY_MS > deadline) throw error;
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

/** The updates that the database does not have. Throws when the record is not ours or is newer. */
async function findMissing(
  client: PoolClient,
  updates: Update[],
): Promise<{ missing: Update[]; isNew: boolean }> {
  const applied = await appliedUpdates(client);
  const known = new Set(updates.map((update) => update.folderMillis));
  if (applied.size > 0) {
    // Every version has the baseline, so a record without it is not ours.
    if (!applied.has(updates[0].folderMillis)) throw new StartError(EXISTING_TABLES);
    if ([...applied].some((time) => !known.has(time))) throw new StartError(NEWER_VERSION);
  }
  const missing = updates.filter((update) => !applied.has(update.folderMillis));
  return { missing, isNew: applied.size === 0 };
}

/** With the search_path that every other query of GenReady has. */
async function checkSearchPath(client: PoolClient): Promise<void> {
  const { rows } = await client.query(
    `SELECT to_regclass('users') = to_regclass('public.users') AS ours`,
  );
  if (!rows[0]?.ours) throw new StartError(OTHER_SEARCH_PATH);
}

/** For the setup check: how many updates the next start makes. Changes nothing. */
export async function countMissingUpdates(
  pool: Pool,
  { folder = findFolder() } = {},
): Promise<number> {
  const updates = readUpdates(folder);
  const client = await pool.connect();
  // As in connect(): the query that runs gets the same error.
  client.on('error', () => {});
  try {
    const { missing, isNew } = await findMissing(client, updates);
    if (missing.length === 0) await checkSearchPath(client);
    if (isNew) {
      const { rows } = await client.query(
        `SELECT to_regclass('public.users') IS NOT NULL AS found`,
      );
      if (rows[0]?.found) throw new StartError(EXISTING_TABLES);
    }
    return missing.length;
  } finally {
    client.release();
  }
}

async function applyMissing(client: PoolClient, updates: Update[]): Promise<number> {
  const { missing, isNew } = await findMissing(client, updates);
  if (missing.length === 0) return 0;

  await client.query('CREATE SCHEMA IF NOT EXISTS drizzle');
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${RECORD} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
  );
  for (const update of missing) {
    for (const [i, statement] of update.sql.entries()) {
      try {
        await client.query(statement);
      } catch (err) {
        // "already exists" in a database without a record: the tables are not ours.
        if (isNew && ['42P07', '42710'].includes(codeOf(err))) {
          throw new StartError(EXISTING_TABLES);
        }
        throw new StatementError(update.name, i + 1, err);
      }
    }
    await client.query(`INSERT INTO ${RECORD} (hash, created_at) VALUES ($1, $2)`, [
      update.hash,
      update.folderMillis,
    ]);
  }
  return missing.length;
}

/**
 * Brings the tables to this version, or throws an error whose message tells
 * the user what to do. `folder` is only for the tests.
 */
export async function migrateSelfHost(pool: Pool, { folder = findFolder() } = {}): Promise<void> {
  const updates = readUpdates(folder);
  const client = await connect(pool);
  try {
    // Read committed: the second of two copies must see what the first one did.
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    // A limit of the user or the database must not stop a long update.
    // pg_settings has only the names that this version of Postgres knows.
    await client.query(`SELECT set_config(name, '0', true) FROM pg_settings WHERE name IN
      ('statement_timeout', 'idle_in_transaction_session_timeout', 'transaction_timeout')`);
    await client.query(`SET LOCAL lock_timeout = '60s'`);
    // The files name tables without a schema.
    await client.query('SET LOCAL search_path = public');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('genready_selfhost_migrate'))`);
    const count = await applyMissing(client, updates);
    await client.query('COMMIT');
    await checkSearchPath(client);
    console.log(`The database is ready (new updates: ${count}).`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release(true);
    throw updateProblem(err);
  }
  client.release();
}
