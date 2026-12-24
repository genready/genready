/**
 * Makes the tables of a self-hosted copy in the database of DATABASE_URL, with
 * the files of migrations/selfhost, as the start of a self-hosted copy does.
 * The database tests in CI use it: they need the tables that a self-hoster has.
 */
if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL to a Postgres database for tests. Never use production.');
  process.exit(1);
}

// After the check: server/db.ts throws without DATABASE_URL.
const { pool } = await import('../server/db');
const { migrateSelfHost } = await import('../server/selfHost/migrate');
try {
  await migrateSelfHost(pool);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
