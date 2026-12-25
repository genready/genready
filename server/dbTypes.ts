/**
 * The database types for the whole server. Import them from here, never from a
 * driver package: server/db.ts picks the driver from the address, so a type
 * may only have what both drivers have.
 */
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool as PgPool, PoolClient as PgPoolClient } from 'pg';

export interface PoolClient extends Pick<PgPoolClient, 'query' | 'release'> {
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export interface Pool extends Pick<
  PgPool,
  'query' | 'end' | 'totalCount' | 'idleCount' | 'waitingCount'
> {
  connect(): Promise<PoolClient>;
  on(event: 'error', listener: (err: Error) => void): unknown;
  on(event: 'connect', listener: () => void): unknown;
}

/** The query builder. TypeScript checks in server/db.ts that both adapters fit. */
export type Database<TSchema extends Record<string, unknown>> = NodePgDatabase<TSchema>;
