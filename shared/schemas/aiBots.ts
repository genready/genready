import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  timestamp,
  uuid,
  integer,
  smallint,
  boolean,
  date,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { domains } from './domains';

/**
 * Tables of the AI bot visits (phase 4). migrations/0037_ai_bots.sql mirrors
 * this file, with the same constraint and index names. Keep the two in step:
 * production applies this file with `drizzle-kit push`. No table holds an IP
 * address. The visit rows hold counts per day, bot and page only.
 */

/** One Cloudflare account a user connected for bot requests. */
export const cloudflareConnections = pgTable(
  'cloudflare_connections',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    cfUserId: text('cf_user_id').notNull(),
    label: varchar('label', { length: 320 }).notNull(),
    /** Encrypted with the per-purpose Cloudflare key. Never log it. */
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
  (table) => [uniqueIndex('uq_cloudflare_connections_user_cf').on(table.userId, table.cfUserId)],
);

/** A Cloudflare zone a connection can read. */
export const cloudflareZones = pgTable(
  'cloudflare_zones',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => cloudflareConnections.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    zoneId: varchar('zone_id', { length: 64 }).notNull(),
    name: varchar('name', { length: 253 }).notNull(),
    plan: varchar('plan', { length: 64 }),
    listed: boolean('listed').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    uniqueIndex('uq_cloudflare_zones_connection_zone').on(table.connectionId, table.zoneId),
    index('idx_cloudflare_zones_user_id').on(table.userId),
  ],
);

/** The one zone a domain reads its bot requests from. */
export const cloudflareDomainLinks = pgTable(
  'cloudflare_domain_links',
  {
    domainId: uuid('domain_id')
      .primaryKey()
      .references(() => domains.id, { onDelete: 'cascade' }),
    zoneRowId: uuid('zone_row_id')
      .notNull()
      .references(() => cloudflareZones.id, { onDelete: 'cascade' }),
    historyLoadedAt: timestamp('history_loaded_at', { withTimezone: true }),
    lastSyncedDay: date('last_synced_day'),
    hasTraffic: boolean('has_traffic'),
    /** An error label, never a message. */
    lastError: varchar('last_error', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [index('idx_cloudflare_domain_links_zone').on(table.zoneRowId)],
);

/** The AI bot state of a domain: where its numbers come from, and the robots.txt check. */
export const aiBotSites = pgTable('ai_bot_sites', {
  domainId: uuid('domain_id')
    .primaryKey()
    .references(() => domains.id, { onDelete: 'cascade' }),
  source: varchar('source', { length: 16 }).notNull(),
  robotsBlockedBots: text('robots_blocked_bots')
    .array()
    .notNull()
    .default(sql`'{}'`),
  robotsCheckedAt: timestamp('robots_checked_at', { withTimezone: true }),
  /** Set when the owner lacks the plan feature. The visit rows go 90 days after it. */
  historyLostAt: timestamp('history_lost_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`NOW()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`NOW()`),
});

/** A bot that the owner blocks on purpose, so the report does not call it a problem. */
export const aiBotIntentionalBlocks = pgTable(
  'ai_bot_intentional_blocks',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    bot: varchar('bot', { length: 32 }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    primaryKey({
      name: 'ai_bot_intentional_blocks_domain_id_bot_pk',
      columns: [table.domainId, table.bot],
    }),
  ],
);

/** Daily visit totals per domain, source and bot. Kept 16 months. */
export const aiBotDaily = pgTable(
  'ai_bot_daily',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    source: varchar('source', { length: 16 }).notNull(),
    date: date('date').notNull(),
    bot: varchar('bot', { length: 32 }).notNull(),
    read: integer('read').notNull().default(0),
    refusedCloudflare: integer('refused_cloudflare').notNull().default(0),
    refusedServer: integer('refused_server').notNull().default(0),
    refusedStatus: smallint('refused_status'),
    notFound: integer('not_found').notNull().default(0),
    serverError: integer('server_error').notNull().default(0),
    unconfirmed: integer('unconfirmed').notNull().default(0),
    estimated: boolean('estimated').notNull().default(false),
  },
  (table) => [
    primaryKey({
      name: 'ai_bot_daily_domain_id_source_date_bot_pk',
      columns: [table.domainId, table.source, table.date, table.bot],
    }),
    index('idx_ai_bot_daily_date').on(table.date),
  ],
);

/** Daily visits per page, bot and status. At most 2,000 rows a day and domain. Kept 90 days. */
export const aiBotPageDaily = pgTable(
  'ai_bot_page_daily',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    source: varchar('source', { length: 16 }).notNull(),
    date: date('date').notNull(),
    bot: varchar('bot', { length: 32 }).notNull(),
    pathHash: varchar('path_hash', { length: 64 }).notNull(),
    status: smallint('status').notNull(),
    path: varchar('path', { length: 2048 }).notNull(),
    outcome: varchar('outcome', { length: 16 }).notNull(),
    visits: integer('visits').notNull(),
  },
  (table) => [
    primaryKey({
      name: 'ai_bot_page_daily_pk',
      columns: [table.domainId, table.source, table.date, table.bot, table.pathHash, table.status],
    }),
    index('idx_ai_bot_page_daily_date').on(table.date),
  ],
);

export type CloudflareConnection = typeof cloudflareConnections.$inferSelect;
export type InsertCloudflareConnection = typeof cloudflareConnections.$inferInsert;
export type CloudflareZone = typeof cloudflareZones.$inferSelect;
export type InsertCloudflareZone = typeof cloudflareZones.$inferInsert;
export type CloudflareDomainLink = typeof cloudflareDomainLinks.$inferSelect;
export type InsertCloudflareDomainLink = typeof cloudflareDomainLinks.$inferInsert;
export type AiBotSite = typeof aiBotSites.$inferSelect;
export type InsertAiBotSite = typeof aiBotSites.$inferInsert;
export type AiBotIntentionalBlock = typeof aiBotIntentionalBlocks.$inferSelect;
export type AiBotDailyRow = typeof aiBotDaily.$inferSelect;
export type InsertAiBotDailyRow = typeof aiBotDaily.$inferInsert;
export type AiBotPageDailyRow = typeof aiBotPageDaily.$inferSelect;
export type InsertAiBotPageDailyRow = typeof aiBotPageDaily.$inferInsert;
