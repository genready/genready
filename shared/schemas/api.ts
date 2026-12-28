import { isApiScope } from '../apiScopes';
import { limitedList } from '../limitedList';
import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  timestamp,
  uuid,
  index,
  integer,
  bigserial,
  smallint,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';
import { z } from 'zod';
import { users } from './auth';
import { domains } from './domains';

// API Keys table for public API access
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    keyHash: varchar('key_hash', { length: 64 }).notNull().unique(), // SHA-256 hash, never store plaintext
    keyPrefix: varchar('key_prefix', { length: 12 }).notNull(), // e.g. "gr_live_abc1" for display
    name: varchar('name', { length: 100 }).notNull(), // user-given name
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`'{analyze,report:read,report:list,usage:read}'`),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    lastIp: varchar('last_ip', { length: 45 }),
    /**
     * Set for a one-site key. The reference is lazy (AnyPgColumn) because
     * domains.ts imports apiKeys; the callback runs only at introspection time.
     */
    domainId: uuid('domain_id').references((): AnyPgColumn => domains.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_api_keys_user_id').on(table.userId),
    index('idx_api_keys_key_hash').on(table.keyHash),
    index('idx_api_keys_key_prefix').on(table.keyPrefix),
  ],
);

export const insertApiKeySchema = createInsertSchema(apiKeys).pick({
  userId: true,
  keyHash: true,
  keyPrefix: true,
  name: true,
  scopes: true,
  expiresAt: true,
});

export const createApiKeyRequestSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100, 'Name cannot exceed 100 characters'),
  // Validated against the shared list: an unknown scope would be stored,
  // authenticate normally, and then 403 on every call it was meant to allow.
  // An omitted `scopes` means "use the defaults". An empty array used to mean
  // the same thing, which silently granted four scopes to a caller who had
  // explicitly asked for none.
  scopes: limitedList(
    z.array(z.string().refine(isApiScope, 'Unknown scope')).min(1, 'Pick at least one permission'),
    50,
    'Pick at most 50 permissions',
  ).optional(),
  // Limit the key to one of the owner's sites. The server then ignores `scopes`
  // and grants the WordPress set; see routes/apiKeys.ts.
  domainId: z.string().uuid('Invalid site').optional(),
});

export type InsertApiKey = z.infer<typeof insertApiKeySchema>;
export type ApiKey = typeof apiKeys.$inferSelect;
export type CreateApiKeyRequest = z.infer<typeof createApiKeyRequestSchema>;

// API Usage Log table for tracking API usage
export const apiUsageLog = pgTable(
  'api_usage_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    // Null for a call made with an OAuth token: it is not a row of api_keys,
    // but the call still uses the account's API credits.
    apiKeyId: uuid('api_key_id').references(() => apiKeys.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: varchar('endpoint', { length: 100 }).notNull(),
    method: varchar('method', { length: 10 }).notNull(),
    statusCode: smallint('status_code').notNull(),
    responseTimeMs: integer('response_time_ms').notNull(),
    ip: varchar('ip', { length: 45 }),
    userAgent: varchar('user_agent', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_api_usage_log_api_key_created').on(table.apiKeyId, table.createdAt),
    index('idx_api_usage_log_user_created').on(table.userId, table.createdAt),
  ],
);

export const insertApiUsageLogSchema = createInsertSchema(apiUsageLog).pick({
  apiKeyId: true,
  userId: true,
  endpoint: true,
  method: true,
  statusCode: true,
  responseTimeMs: true,
  ip: true,
  userAgent: true,
});

export type InsertApiUsageLog = z.infer<typeof insertApiUsageLogSchema>;
export type ApiUsageLog = typeof apiUsageLog.$inferSelect;

/**
 * Shared rate-limit counters - pm2 runs multiple cluster instances, so
 * in-memory stores undercount. Rows are upserted atomically per window.
 */
export const apiRateLimits = pgTable('api_rate_limits', {
  key: text('key').primaryKey(),
  hits: integer('hits').notNull().default(0),
  resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
});
