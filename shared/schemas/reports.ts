import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  jsonb,
  timestamp,
  uuid,
  index,
  uniqueIndex,
  boolean,
} from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';
import { z } from 'zod';
import { users } from './auth';

export const analysisReports = pgTable(
  'analysis_reports',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }), // User who owns this report
    sessionId: varchar('session_id', { length: 64 }), // For tracking unregistered users via localStorage
    url: text('url').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('processing'),
    errorMessage: text('error_message'), // Store error message when analysis fails
    deterministicData: jsonb('deterministic_data'),
    llmData: jsonb('llm_data'),
    finalScores: jsonb('final_scores'),
    extractedText: text('extracted_text'), // Store the extracted text for readability analysis
    markdownContent: text('markdown_content'), // Store HTML converted to markdown
    screenshotUrl: text('screenshot_url'), // File-based screenshot URL
    aiPromptResults: jsonb('ai_prompt_results'), // Store results from AI prompts
    aiPromptPositions: jsonb('ai_prompt_positions'), // Store display positions for AI prompt results
    cleanedHtml: text('cleaned_html'), // Store cleaned HTML from Readability
    readabilityMarkdown: text('readability_markdown'), // Store markdown converted from Readability's cleaned HTML
    contentAuthor: text('content_author'), // Store article author extracted by Readability
    contentPublishedDate: timestamp('content_published_date', { withTimezone: true }), // Store article publish date
    contentLastUpdatedDate: timestamp('content_last_updated_date', { withTimezone: true }), // Store article last updated date
    readabilityStaticMarkdown: text('readability_static_markdown'), // Readability markdown from static HTML (used for Fast Crawler view)
    mainTextMarkdown: text('main_text_markdown'), // Rendered page's main text as markdown, set only when the JS gap was counted on main text (Deep Crawler view)
    mainTextStaticMarkdown: text('main_text_static_markdown'), // Raw HTML's main text as markdown, set with mainTextMarkdown (Fast Crawler view)
    contentHash: varchar('content_hash', { length: 64 }), // SHA-256 hash of stripped static HTML for cache dedup
    currentStage: text('current_stage'), // Live sub-stage label shown in the progress tracker; cleared on completion
    domainId: uuid('domain_id'), // FK to domains.id - created via migration, nullable
    fromCache: boolean('from_cache').notNull().default(false), // true when analysis was cloned from the content-hash cache
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_analysis_reports_user_id').on(table.userId),
    index('idx_analysis_reports_session_id').on(table.sessionId),
    index('idx_analysis_reports_created_at').on(table.createdAt),
    index('idx_analysis_reports_user_id_created_at').on(table.userId, table.createdAt),
    index('idx_analysis_reports_session_id_user_id').on(table.sessionId, table.userId),
    index('idx_analysis_reports_domain_id').on(table.domainId),
  ],
);

export const insertAnalysisReportSchema = createInsertSchema(analysisReports).pick({
  userId: true,
  sessionId: true,
  url: true,
});

export type InsertAnalysisReport = z.infer<typeof insertAnalysisReportSchema>;
export type AnalysisReport = typeof analysisReports.$inferSelect;

/**
 * A scan the WordPress plugin started without an account. Only the hash of
 * the scan token is stored: the token itself goes to the plugin once, in the
 * 202 answer. The row goes when the account adopts the scan, or after 30 days
 * (server/jobs/unclaimedAccountCleanup.ts). The report row stays, like every
 * other anonymous report. No RLS, like domains: every query filters by report
 * ID or token hash.
 */
export const wpAnonymousScans = pgTable(
  'wp_anonymous_scans',
  {
    reportId: uuid('report_id')
      .primaryKey()
      .references(() => analysisReports.id, { onDelete: 'cascade' }),
    host: varchar('host', { length: 253 }).notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_wp_anonymous_scans_token_hash').on(table.tokenHash),
    index('idx_wp_anonymous_scans_created_at').on(table.createdAt),
  ],
);

export type WpAnonymousScan = typeof wpAnonymousScans.$inferSelect;

/**
 * A fresh scan its owner deleted on the day it was made. The daily fair-use
 * cap counts a user's non-cached reports, so without this a deleted report
 * gave the scan back and a Free user could delete their way past the cap.
 * Only same-day deletions are kept; older rows no longer matter and are
 * pruned when the user deletes again.
 */
export const deletedScanTombstones = pgTable(
  'deleted_scan_tombstones',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** When the deleted report was created, so it counts in that day's cap. */
    scannedAt: timestamp('scanned_at', { withTimezone: true }).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_deleted_scan_tombstones_user_scanned').on(table.userId, table.scannedAt)],
);
