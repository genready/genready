import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as auth from '@shared/schemas/auth';
import * as reports from '@shared/schemas/reports';
import * as api from '@shared/schemas/api';
import * as webhooks from '@shared/schemas/webhooks';
import * as articles from '@shared/schemas/articles';
import * as security from '@shared/schemas/security';
import * as settings from '@shared/schemas/settings';
import * as analytics from '@shared/schemas/analytics';
import * as scheduledScansSchema from '@shared/schemas/scheduledScans';

const schema = {
  ...auth,
  ...reports,
  ...api,
  ...webhooks,
  ...articles,
  ...security,
  ...settings,
  ...analytics,
  ...scheduledScansSchema,
};
import { dbLogger } from './utils/logger';
import { pickDriver } from './dbDriver';
import type { ClientBase } from 'pg';
import type { Database, Pool } from './dbTypes';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be set. Did you forget to provision a database?');
}

// Pool size is env-configurable (Issue #11)
const POOL_MAX = parseInt(process.env.DB_POOL_MAX || '20', 10);
const POOL_MIN = parseInt(process.env.DB_POOL_MIN || '2', 10);
const POOL_WARN_THRESHOLD = parseInt(process.env.DB_POOL_WARN_THRESHOLD || '3', 10);

// Create pool with configuration optimized for production cluster deployment
const poolOptions = {
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  max: POOL_MAX,
  min: POOL_MIN,
  allowExitOnIdle: true,
};

const nodeRequire = createRequire(import.meta.url);

/**
 * Loads the ES module that `import name` gives, but at once. Do not use
 * `await import()` here: in the esbuild bundle a top-level await makes every
 * module that imports this one asynchronous, and the ones that import each
 * other in a circle then wait forever, so the server hangs at start.
 */
function load(name: string): unknown {
  return nodeRequire(fileURLToPath(import.meta.resolve(name)));
}

/**
 * Drizzle makes the pool, so both use the same copy of the driver. tsx can
 * load a second copy. With a pool of the other copy the Neon adapter does not
 * see that it is a pool, and sends BEGIN and the queries of one transaction to
 * different connections.
 */
function openNeon(): { pool: Pool; db: Database<typeof schema> } {
  const { drizzle } = load(
    'drizzle-orm/neon-serverless',
  ) as typeof import('drizzle-orm/neon-serverless');
  // Neon connects over a WebSocket.
  const { default: ws } = load('ws') as typeof import('ws');
  const neonDb = drizzle({ connection: poolOptions, ws, schema });
  return { pool: neonDb.$client, db: neonDb };
}

function openPg(): { pool: Pool; db: Database<typeof schema> } {
  const { drizzle } = load(
    'drizzle-orm/node-postgres',
  ) as typeof import('drizzle-orm/node-postgres');
  const connection = {
    ...poolOptions,
    // Keeps an idle TCP connection open through a firewall or a Docker network.
    keepAlive: true,
    // Reports cut days in the time zone of the connection. Neon uses UTC, but
    // another server can have any. The pool waits for this before the first query.
    onConnect: async (client: ClientBase) => {
      await client.query("SET TIME ZONE 'UTC'");
    },
  };
  const pgDb = drizzle({ connection, schema });
  return { pool: pgDb.$client, db: pgDb };
}

/** Neon for a *.neon.tech host, `pg` for every other one. DATABASE_DRIVER wins. */
export const databaseDriver = pickDriver(process.env.DATABASE_URL, process.env.DATABASE_DRIVER);

export const { pool, db } = databaseDriver === 'neon' ? openNeon() : openPg();

// Pool event handlers
pool.on('error', (err) => {
  dbLogger.warn({ err: err.message }, 'Database pool error (non-fatal)');
});

pool.on('connect', () => {
  dbLogger.debug('New database connection established');
  // Pool exhaustion monitoring (Issue #11)
  const total = pool.totalCount;
  const idle = pool.idleCount;
  const waiting = pool.waitingCount;
  const available = POOL_MAX - (total - idle);
  if (available <= POOL_WARN_THRESHOLD) {
    dbLogger.warn(
      { total, idle, waiting, available, max: POOL_MAX },
      `⚠️ DB pool near exhaustion: ${available} connections available (max=${POOL_MAX})`,
    );
  }
});

// ─── Retry logic ────────────────────────────────────────────────────────────

/** Delays that indicate transient Neon / Postgres errors worth retrying */
const TRANSIENT_ERROR_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'CONNECTION_TERMINATED',
  '08006', // connection_failure
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '53300', // too_many_connections
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
]);

function isTransient(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as any;
  if (TRANSIENT_ERROR_CODES.has(e.code)) return true;
  const msg: string = (e.message || '').toLowerCase();
  return (
    msg.includes('connection reset') ||
    msg.includes('timeout') ||
    msg.includes('too many connections') ||
    msg.includes('connection terminated')
  );
}

const RETRY_DELAYS_MS = [100, 500, 2000];

/**
 * Execute a database operation with exponential-backoff retry for transient
 * Neon/Postgres failures.
 *
 * @param operation  Async function that performs the DB work.
 * @param label      Human-readable label used in log messages.
 */
export async function queryWithRetry<T>(
  operation: () => Promise<T>,
  label = 'db query',
): Promise<T> {
  let lastErr: unknown;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (!isTransient(err) || attempt === RETRY_DELAYS_MS.length) {
        throw err;
      }
      const delayMs = RETRY_DELAYS_MS[attempt];
      dbLogger.warn(
        { label, attempt: attempt + 1, delayMs, err: (err as any)?.message },
        `Transient DB error — retrying in ${delayMs}ms`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastErr; // unreachable, but satisfies TS
}

// ─── Connection test ─────────────────────────────────────────────────────────

/** Test database connectivity; returns true on success, false on failure. */
export async function testDatabaseConnection(): Promise<boolean> {
  dbLogger.info(`Database driver: ${databaseDriver}`);
  try {
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();
    dbLogger.info('Database connection test passed');
    return true;
  } catch (error) {
    // `pg` gives an error without a message when every address of a host refuses.
    const { message, code } = (error ?? {}) as { message?: string; code?: string };
    dbLogger.warn({ err: message || code }, 'Database connection test failed');
    return false;
  }
}
