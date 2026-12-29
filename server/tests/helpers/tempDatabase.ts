import { randomBytes } from 'node:crypto';
import { Client } from 'pg';

/** Every temporary database has this prefix, so a forgotten one is easy to find. */
export const TEMP_DATABASE_PREFIX = 'genready_migrate_test_';

export interface TempDatabase {
  name: string;
  url: string;
  /** A setting for new connections, for example `search_path = x`. Use it before the first one. */
  set(setting: string): Promise<void>;
  /** Closes every connection to it and deletes it. */
  drop(): Promise<void>;
}

/** One command on the server of `serverUrl`, in the database that the address names. */
export async function onServer(serverUrl: string, sql: string): Promise<void> {
  const client = new Client({ connectionString: serverUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/**
 * Makes an empty database on the server of `serverUrl`. The database that the
 * address names is only used to send these commands; nothing in it changes.
 * Needs Postgres 13 or newer (DROP DATABASE ... FORCE).
 */
export async function createTempDatabase(serverUrl: string): Promise<TempDatabase> {
  const name = TEMP_DATABASE_PREFIX + randomBytes(6).toString('hex');
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  await onServer(serverUrl, `CREATE DATABASE "${name}" TEMPLATE template0`);
  return {
    name,
    url: url.href,
    set: (setting) => onServer(serverUrl, `ALTER DATABASE "${name}" SET ${setting}`),
    drop: () => onServer(serverUrl, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
  };
}

/** Deletes the temporary databases that cancelled runs left behind. */
export async function dropUnusedTempDatabases(serverUrl: string): Promise<void> {
  const client = new Client({ connectionString: serverUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ datname: string }>(
      'SELECT datname FROM pg_database WHERE starts_with(datname, $1)',
      [TEMP_DATABASE_PREFIX],
    );
    for (const { datname } of rows) {
      // Without FORCE, Postgres refuses to delete a database that a run still uses.
      await client.query(`DROP DATABASE IF EXISTS "${datname}"`).then(
        () => console.log(`Deleted ${datname}.`),
        (err: Error) => console.log(`Kept ${datname}: ${err.message}`),
      );
    }
  } finally {
    await client.end();
  }
}
