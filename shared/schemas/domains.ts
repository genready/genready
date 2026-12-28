import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  jsonb,
  timestamp,
  uuid,
  integer,
  numeric,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';
import { z } from 'zod';
import { users } from './auth';
import { apiKeys } from './api';

export const domains = pgTable(
  'domains',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    hostname: varchar('hostname', { length: 253 }).notNull(),
    displayName: text('display_name'),
    // The client this domain's reports are prepared for, printed on
    // white-label PDF exports as "Prepared by <brand> for <clientName>".
    // Null omits that line.
    clientName: varchar('client_name', { length: 120 }),
    verificationStatus: varchar('verification_status', { length: 16 })
      .notNull()
      .default('unverified'),
    verificationMethod: varchar('verification_method', { length: 16 }),
    verificationToken: varchar('verification_token', { length: 64 }).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    lastVerificationCheck: timestamp('last_verification_check', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    /** 'wordpress' when added through the plugin; null for the web app. */
    connectedVia: varchar('connected_via', { length: 32 }),
    pluginVersion: varchar('plugin_version', { length: 32 }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /** Set when the site is over the plan limit. Null means active. */
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    /** Set while the owner shares the site report: anyone with the link reads it. */
    sharedAt: timestamp('shared_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_domains_user_id').on(table.userId),
    index('idx_domains_hostname').on(table.hostname),
    uniqueIndex('uq_domains_verified_hostname')
      .on(table.hostname)
      .where(sql`verification_status = 'verified' AND archived_at IS NULL`),
    // One live row per account and hostname. Archived rows may repeat.
    uniqueIndex('uq_domains_user_hostname')
      .on(table.userId, table.hostname)
      .where(sql`archived_at IS NULL`),
  ],
);

export const siteAnalyses = pgTable(
  'site_analyses',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 24 }).notNull().default('discovering'),
    errorMessage: text('error_message'),
    /**
     * Set when the API started this run rather than the dashboard. It is what
     * a regression webhook is delivered against, and null for every run a
     * person started by hand.
     */
    apiKeyId: uuid('api_key_id').references(() => apiKeys.id, { onDelete: 'set null' }),
    /**
     * 'full' for a site analysis, 'rescan' for a re-check of a few pages after
     * a fix. A rescan copies the last complete run and re-analyzes only the
     * chosen pages, so it is a complete site report too. Only 'full' runs
     * count toward the weekly limit.
     */
    kind: varchar('kind', { length: 16 }).notNull().default('full'),
    /**
     * Rescans only: the issue being re-checked, the run it was merged into,
     * and each re-scanned page's state before the re-scan (shape: RescanOf
     * in shared/rescan.ts). Lets the re-scan page say "fixed" per page.
     */
    rescanOf: jsonb('rescan_of'),
    /**
     * How to curate once discovery finishes, when there is no human to ask.
     * See server/services/siteAnalysis/autoCurate.ts. Null means this run
     * waits for a person, which is the dashboard's behaviour.
     */
    autoCuration: jsonb('auto_curation'),
    discoveredUrls: jsonb('discovered_urls'),
    selectedUrls: jsonb('selected_urls'),
    sampledUrls: jsonb('sampled_urls'),
    pageTypeDistribution: jsonb('page_type_distribution'),
    sections: jsonb('sections'),
    aggregateScores: jsonb('aggregate_scores'),
    siteChecks: jsonb('site_checks'),
    totalPages: integer('total_pages').notNull().default(0),
    completedPages: integer('completed_pages').notNull().default(0),
    failedPages: integer('failed_pages').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_site_analyses_domain_id').on(table.domainId),
    index('idx_site_analyses_user_id').on(table.userId),
    index('idx_site_analyses_created_at').on(table.createdAt),
  ],
);

export const siteAnalysisPages = pgTable(
  'site_analysis_pages',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    siteAnalysisId: uuid('site_analysis_id')
      .notNull()
      .references(() => siteAnalyses.id, { onDelete: 'cascade' }),
    // FK to analysis_reports.id - no .references() to avoid circular import with reports.ts
    analysisReportId: uuid('analysis_report_id'),
    url: text('url').notNull(),
    pageType: varchar('page_type', { length: 24 }).notNull(),
    weight: numeric('weight', { precision: 4, scale: 2 }).notNull().default('1.0'),
    sectionId: text('section_id'),
    status: varchar('status', { length: 16 }).notNull().default('pending'),
  },
  (table) => [
    index('idx_site_analysis_pages_site_id').on(table.siteAnalysisId),
    index('idx_site_analysis_pages_report_id').on(table.analysisReportId),
    index('idx_site_analysis_pages_section_id').on(table.siteAnalysisId, table.sectionId),
  ],
);

export const insertDomainSchema = createInsertSchema(domains, {
  hostname: z.string().min(3).max(253),
}).pick({
  userId: true,
  hostname: true,
  displayName: true,
  verificationToken: true,
});

export const insertSiteAnalysisSchema = createInsertSchema(siteAnalyses).pick({
  domainId: true,
  userId: true,
});

export type InsertDomain = z.infer<typeof insertDomainSchema>;
export type InsertSiteAnalysis = z.infer<typeof insertSiteAnalysisSchema>;
export type Domain = typeof domains.$inferSelect;
export type SiteAnalysis = typeof siteAnalyses.$inferSelect;
export type SiteAnalysisPage = typeof siteAnalysisPages.$inferSelect;
