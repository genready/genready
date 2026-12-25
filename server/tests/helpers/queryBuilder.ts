import { drizzle } from 'drizzle-orm/neon-serverless';
import type { DbExecutor } from '../../dbExecutor';

/** The real query builder without a connection: it builds SQL and never runs it. */
export const queryBuilder = (): DbExecutor => drizzle.mock() as unknown as DbExecutor;
