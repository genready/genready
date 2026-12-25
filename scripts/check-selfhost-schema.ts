/**
 * Compares two new databases: one made by `drizzle-kit push`, one by the start
 * of a self-hosted copy. Run it with scripts/check-selfhost-schema.sh.
 */
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';
import { migrateSelfHost } from '../server/selfHost/migrate';
import { createTempDatabase, type TempDatabase } from '../server/tests/helpers/tempDatabase';

// Everything outside the schemas of Postgres and the record of the updates.
const OURS = `n.nspname NOT LIKE 'pg\\_%' AND n.nspname NOT IN ('information_schema', 'drizzle')`;

/** Each query gives one text for each object. The order of the columns does not count. */
const PARTS: Record<string, string> = {
  relations: `
    SELECT format('%I.%I kind=%s rls=%s options=%s', n.nspname, c.relname, c.relkind,
      c.relrowsecurity, c.reloptions) AS item
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${OURS}`,
  columns: `
    SELECT format('%I.%I.%I %s notnull=%s identity=%s generated=%s collation=%s default=%s',
      n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull,
      a.attidentity, a.attgenerated, a.attcollation::regcollation,
      pg_get_expr(d.adbin, d.adrelid)) AS item
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE ${OURS} AND a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'p', 'v', 'm')`,
  constraints: `
    SELECT format('%s %I %s', k.conrelid::regclass, k.conname, pg_get_constraintdef(k.oid)) AS item
    FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace WHERE ${OURS}`,
  indexes: `
    SELECT pg_get_indexdef(i.indexrelid) AS item
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${OURS}`,
  enums: `
    SELECT format('%I.%I %s', n.nspname, t.typname,
      (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
       FROM pg_enum e WHERE e.enumtypid = t.oid)) AS item
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE ${OURS} AND t.typtype = 'e'`,
  functions: `
    SELECT pg_get_functiondef(p.oid) AS item
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE ${OURS} AND p.prokind IN ('f', 'p')`,
  triggers: `SELECT pg_get_triggerdef(oid) AS item FROM pg_trigger WHERE NOT tgisinternal`,
  policies: `SELECT policies::text AS item FROM pg_policies policies`,
  extensions: `SELECT extname::text AS item FROM pg_extension`,
};

async function describeDatabase(pool: Pool): Promise<Record<string, string[]>> {
  const parts: Record<string, string[]> = {};
  for (const [name, sql] of Object.entries(PARTS)) {
    const { rows } = await pool.query<{ item: string }>(sql);
    parts[name] = rows.map((row) => row.item).sort();
  }
  return parts;
}

function push(url: string): void {
  const { status, stdout, stderr } = spawnSync('npx', ['drizzle-kit', 'push', '--force'], {
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
  });
  // It also ends with 0 after an error. The same check as in deploy.yml.
  const printedError = /^(?:\s|\p{Cc}\[[\d;]*[A-Z])*error/imu.test(`${stdout}\n${stderr}`);
  if (status !== 0 || printedError)
    throw new Error(`drizzle-kit push failed:\n${stdout}\n${stderr}`);
}

async function main(serverUrl: string): Promise<boolean> {
  const databases: TempDatabase[] = [];
  const pools: Pool[] = [];
  const open = async () => {
    const database = await createTempDatabase(serverUrl);
    databases.push(database);
    const pool = new Pool({ connectionString: database.url });
    pool.on('error', () => {});
    pools.push(pool);
    return { url: database.url, pool };
  };
  try {
    const pushed = await open();
    const updated = await open();
    push(pushed.url);
    await migrateSelfHost(updated.pool);
    const [wanted, found] = [
      await describeDatabase(pushed.pool),
      await describeDatabase(updated.pool),
    ];
    if (wanted.columns.length === 0) throw new Error('drizzle-kit push made no table.');
    let same = true;
    for (const part of Object.keys(PARTS)) {
      const missing = wanted[part].filter((item) => !found[part].includes(item));
      const extra = found[part].filter((item) => !wanted[part].includes(item));
      same &&= missing.length + extra.length === 0;
      console.log(`${part}: ${wanted[part].length} from push, ${found[part].length} from files`);
      for (const item of missing) console.log(`  only push:  ${item}`);
      for (const item of extra) console.log(`  only files: ${item}`);
    }
    return same;
  } finally {
    await Promise.allSettled(pools.map((pool) => pool.end()));
    await Promise.all(databases.map((database) => database.drop()));
  }
}

const same = await main(process.env.DATABASE_URL ?? '');
console.log(same ? 'Both databases are the same.' : 'The databases are different.');
if (!same) process.exitCode = 1;
