/** One database transaction on one pool client. Used by the run queue and the answer store. */
import type { PoolClient } from '@neondatabase/serverless';
import { pool } from '../../db';

/**
 * Runs `fn` in one transaction on one client. An error is thrown to the caller
 * after ROLLBACK. The client is always released. A client that cannot roll
 * back is closed, so no open transaction goes back to the pool.
 */
export async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {
      broken = true;
    });
    throw err;
  } finally {
    client.release(broken);
  }
}
