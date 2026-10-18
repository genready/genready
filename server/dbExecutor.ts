import type { db } from './db';

/** The app database or a transaction handle from db.transaction(). */
export type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];
