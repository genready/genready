/**
 * Runs *.db.test.ts files on the Neon driver, which production uses. The tests
 * get a new database on the server of E2E_DATABASE_URL, with the tables of this
 * commit, so old rows, an old schema or a parallel run cannot fail them.
 *
 *   E2E_DATABASE_URL=... npx tsx scripts/neon-db-tests.ts [--clean] server/tests/x.db.test.ts ...
 *
 * --clean first deletes the databases that cancelled runs left behind.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTempDatabase, dropUnusedTempDatabases } from '../server/tests/helpers/tempDatabase';

const serverUrl = process.env.E2E_DATABASE_URL;
const args = process.argv.slice(2);
const files = args.filter((arg) => arg !== '--clean');
if (!serverUrl || files.length === 0) {
  console.error(
    'Set E2E_DATABASE_URL to a Neon test server, never production, and name the files.',
  );
  process.exit(1);
}

if (args.includes('--clean')) await dropUnusedTempDatabases(serverUrl);
const database = await createTempDatabase(serverUrl);
if (process.env.GITHUB_ACTIONS) {
  // GitHub hides only the exact secret, and the logs are public.
  const { password } = new URL(database.url);
  for (const text of new Set([database.url, password, decodeURIComponent(password)])) {
    if (text) console.log(`::add-mask::${text}`);
  }
}
// The tests compare DATABASE_URL with ~/.genready-e2e-db. A home folder of
// their own keeps the real file of a developer as it is.
const home = mkdtempSync(path.join(tmpdir(), 'genready-neon-'));
try {
  writeFileSync(path.join(home, '.genready-e2e-db'), database.url, { mode: 0o600 });
  const env = {
    ...process.env,
    HOME: home,
    DATABASE_URL: database.url,
    DATABASE_DRIVER: 'neon',
    WP_DB_TESTS: '1',
  };
  const run = (command: string, commandArgs: string[]) =>
    spawnSync(path.resolve('node_modules/.bin', command), commandArgs, { env, stdio: 'inherit' })
      .status === 0;
  const passed =
    run('tsx', ['scripts/migrate-selfhost.ts']) &&
    run('vitest', ['run', ...files, '--no-file-parallelism']);
  if (!passed) process.exitCode = 1;
} finally {
  rmSync(home, { recursive: true, force: true });
  await database.drop();
}
