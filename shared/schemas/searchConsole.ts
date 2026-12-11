import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  timestamp,
  uuid,
  integer,
  boolean,
  date,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { domains } from './domains';

/** One Google account a user connected for Search Console data. */
export const searchConsoleConnections = pgTable(
  'search_console_connections',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    googleSub: varchar('google_sub', { length: 255 }).notNull(),
    googleEmail: varchar('google_email', { length: 320 }).notNull(),
    /** Encrypted with the per-purpose Search Console key. Never log it. */
    refreshTokenEnc: text('refresh_token_enc').notNull(),
    /** 'active' | 'revoked' */
    status: varchar('status', { length: 16 }).notNull().default('active'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    uniqueIndex('uq_search_console_connections_user_sub').on(table.userId, table.googleSub),
  ],
);

/** A Search Console property (`sc-domain:x` or a URL prefix) a connection can read. */
export const searchConsoleProperties = pgTable(
  'search_console_properties',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => searchConsoleConnections.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** As Google gives it: `sc-domain:example.com` or `https://www.example.com/`. */
    siteUrl: varchar('site_url', { length: 2048 }).notNull(),
    permissionLevel: varchar('permission_level', { length: 32 }).notNull(),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    uniqueIndex('uq_search_console_properties_connection_site').on(
      table.connectionId,
      table.siteUrl,
    ),
    index('idx_search_console_properties_user_id').on(table.userId),
  ],
);

/** The one property a domain reads its numbers from. History is loaded per domain. */
export const searchConsoleDomainLinks = pgTable(
  'search_console_domain_links',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    domainId: uuid('domain_id')
      .notNull()
      .unique()
      .references(() => domains.id, { onDelete: 'cascade' }),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => searchConsoleProperties.id, { onDelete: 'cascade' }),
    /** The property covers more than this domain, so every query adds a hostname page filter. */
    filtered: boolean('filtered').notNull().default(false),
    historyLoadedAt: timestamp('history_loaded_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastError: text('last_error'),
    historyLostAt: timestamp('history_lost_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [index('idx_search_console_domain_links_property_id').on(table.propertyId)],
);

/** Daily clicks and impressions per domain. CTR is computed, not stored. */
export const searchConsoleDaily = pgTable(
  'search_console_daily',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    propertyId: uuid('property_id')
      .notNull()
      .references(() => searchConsoleProperties.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    /** 'overall' | 'generativeAi' */
    scope: varchar('scope', { length: 16 }).notNull(),
    clicks: integer('clicks').notNull().default(0),
    impressions: integer('impressions').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.domainId, table.date, table.scope] }),
    index('idx_search_console_daily_property_id').on(table.propertyId),
  ],
);

export type SearchConsoleConnection = typeof searchConsoleConnections.$inferSelect;
export type InsertSearchConsoleConnection = typeof searchConsoleConnections.$inferInsert;
export type SearchConsoleProperty = typeof searchConsoleProperties.$inferSelect;
export type InsertSearchConsoleProperty = typeof searchConsoleProperties.$inferInsert;
export type SearchConsoleDomainLink = typeof searchConsoleDomainLinks.$inferSelect;
export type InsertSearchConsoleDomainLink = typeof searchConsoleDomainLinks.$inferInsert;
export type SearchConsoleDailyRow = typeof searchConsoleDaily.$inferSelect;
export type InsertSearchConsoleDailyRow = typeof searchConsoleDaily.$inferInsert;
