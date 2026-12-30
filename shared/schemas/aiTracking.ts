import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  timestamp,
  uuid,
  integer,
  smallint,
  bigint,
  bigserial,
  boolean,
  date,
  real,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { domains } from './domains';
import { analysisReports } from './reports';

/**
 * Tables of AI visibility tracking (phase 3a). migrations/0030_ai_tracking.sql
 * mirrors this file. Keep the two in step.
 */

/** The tracking settings of one domain. */
export const aiTrackingProfiles = pgTable('ai_tracking_profiles', {
  domainId: uuid('domain_id')
    .primaryKey()
    .references(() => domains.id, { onDelete: 'cascade' }),
  /** 'draft' | 'active' | 'paused' (see PROFILE_STATUSES) */
  status: varchar('status', { length: 16 }).notNull().default('draft'),
  brandNames: text('brand_names')
    .array()
    .notNull()
    .default(sql`'{}'`),
  country: varchar('country', { length: 2 }),
  language: varchar('language', { length: 8 }),
  /** 'mwf' | 'tts' (see SCHEDULES) */
  schedule: varchar('schedule', { length: 3 }).notNull(),
  slotMinute: integer('slot_minute').notNull(),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  searchConsoleConsentAt: timestamp('search_console_consent_at', { withTimezone: true }),
  nextRunDate: date('next_run_date'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`NOW()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`NOW()`),
});

/** A prompt. An edit retires the old row and adds a new one. */
export const aiTrackingPrompts = pgTable(
  'ai_tracking_prompts',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    text: varchar('text', { length: 300 }).notNull(),
    searchQuery: varchar('search_query', { length: 120 }).notNull(),
    /** See PROMPT_GROUPS. `group` is a reserved word in SQL, so the code quotes it. */
    group: varchar('group', { length: 16 }).notNull(),
    branded: boolean('branded').notNull().default(false),
    /** See PROMPT_SOURCES. */
    source: varchar('source', { length: 16 }).notNull(),
    /** See AI_RUN_KINDS. */
    kind: varchar('kind', { length: 16 }).notNull().default('track'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_ai_tracking_prompts_active')
      .on(table.domainId, table.kind)
      .where(sql`${table.retiredAt} IS NULL`),
  ],
);

/** One row per prompt, engine and run date. It is the queue and the facts. Kept forever. */
export const aiTrackingRuns = pgTable(
  'ai_tracking_runs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    promptId: uuid('prompt_id')
      .notNull()
      .references(() => aiTrackingPrompts.id, { onDelete: 'cascade' }),
    /** See AI_ENGINES. */
    engine: varchar('engine', { length: 12 }).notNull(),
    /** See AI_RUN_KINDS. */
    kind: varchar('kind', { length: 16 }).notNull().default('track'),
    runDate: date('run_date').notNull(),
    /** See AI_RUN_STATUSES. */
    status: varchar('status', { length: 16 }).notNull().default('pending'),
    vendor: varchar('vendor', { length: 16 }).notNull().default('cloro'),
    vendorTaskId: text('vendor_task_id'),
    idempotencyKey: varchar('idempotency_key', { length: 64 }),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    creditsReserved: integer('credits_reserved').notNull().default(0),
    creditsCharged: integer('credits_charged').notNull().default(0),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    error: text('error'),
    /** The facts. Null until the run is done. */
    mentioned: boolean('mentioned'),
    cited: boolean('cited'),
    aioPresent: boolean('aio_present'),
    emptyAnswer: boolean('empty_answer'),
    sourceCount: integer('source_count'),
    entities: text('entities').array(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    uniqueIndex('uq_ai_tracking_runs_prompt_engine_date_kind').on(
      table.promptId,
      table.engine,
      table.runDate,
      table.kind,
    ),
    index('idx_ai_tracking_runs_status_lease').on(table.status, table.leaseUntil),
    index('idx_ai_tracking_runs_domain_date').on(table.domainId, table.runDate),
    index('idx_ai_tracking_runs_completed_at').on(table.completedAt),
  ],
);

/** The answer text. server/cleanup.ts deletes it after ANSWER_TEXT_RETENTION_DAYS. */
export const aiAnswerTexts = pgTable(
  'ai_answer_texts',
  {
    runId: uuid('run_id')
      .primaryKey()
      .references(() => aiTrackingRuns.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [index('idx_ai_answer_texts_created_at').on(table.createdAt)],
);

/** Each cited URL once. The code drops URLs over 2048 characters. */
export const aiSourceUrls = pgTable('ai_source_urls', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  url: text('url').notNull().unique(),
  host: varchar('host', { length: 253 }).notNull(),
  firstLabel: text('first_label'),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true })
    .notNull()
    .default(sql`NOW()`),
});

/** Which answer cites which URL. Kept forever. */
export const aiAnswerSources = pgTable(
  'ai_answer_sources',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => aiTrackingRuns.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    sourceUrlId: bigint('source_url_id', { mode: 'number' })
      .notNull()
      .references(() => aiSourceUrls.id),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.position] }),
    index('idx_ai_answer_sources_source_url_id').on(table.sourceUrlId),
  ],
);

/** Weekly totals for the dashboard. `engine` is 'all' or an engine. Kept forever. */
export const aiTrackingWeekly = pgTable(
  'ai_tracking_weekly',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    engine: varchar('engine', { length: 12 }).notNull(),
    branded: boolean('branded').notNull(),
    answers: integer('answers').notNull().default(0),
    mentioned: integer('mentioned').notNull().default(0),
    cited: integer('cited').notNull().default(0),
    aioQueries: integer('aio_queries').notNull().default(0),
    aioPresent: integer('aio_present').notNull().default(0),
    runDays: integer('run_days').notNull().default(0),
    lowPct: real('low_pct'),
    highPct: real('high_pct'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    primaryKey({ columns: [table.domainId, table.weekStart, table.engine, table.branded] }),
  ],
);

/** One row per billing month and level, so a spend alert is sent once. */
export const aiSpendAlerts = pgTable(
  'ai_spend_alerts',
  {
    billingMonth: date('billing_month').notNull(),
    level: smallint('level').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [primaryKey({ columns: [table.billingMonth, table.level] })],
);

/**
 * The spend ledger: one row per UTC day and run kind. It holds no user, no
 * domain and no foreign key, so deleting an account cannot lower the spend.
 * migrations/0031_ai_spend_daily.sql mirrors this table.
 */
export const aiSpendDaily = pgTable(
  'ai_spend_daily',
  {
    day: date('day').notNull(),
    kind: varchar('kind', { length: 16 }).notNull(),
    credits: integer('credits').notNull().default(0),
    snapshotsStarted: integer('snapshots_started').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.day, table.kind] })],
);

/** The free snapshot. One row per account holds both "once per account" and "queued". */
export const aiSnapshots = pgTable(
  'ai_snapshots',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    hostname: varchar('hostname', { length: 253 }).notNull(),
    /** 'queued' | 'running' | 'done' | 'failed' */
    status: varchar('status', { length: 12 }).notNull().default('queued'),
    reusedFromUserId: uuid('reused_from_user_id'),
    requestedAt: timestamp('requested_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    /** The page report that the account started from. Its page gives the prompts. */
    reportId: uuid('report_id').references(() => analysisReports.id, { onDelete: 'set null' }),
    /** When the job claimed the email of the result. Set also when no email is due. */
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_ai_snapshots_hostname_completed_at').on(table.hostname, table.completedAt),
  ],
);

export type AiTrackingProfile = typeof aiTrackingProfiles.$inferSelect;
export type InsertAiTrackingProfile = typeof aiTrackingProfiles.$inferInsert;
export type AiTrackingPrompt = typeof aiTrackingPrompts.$inferSelect;
export type InsertAiTrackingPrompt = typeof aiTrackingPrompts.$inferInsert;
export type AiTrackingRun = typeof aiTrackingRuns.$inferSelect;
export type InsertAiTrackingRun = typeof aiTrackingRuns.$inferInsert;
export type AiAnswerText = typeof aiAnswerTexts.$inferSelect;
export type AiSourceUrl = typeof aiSourceUrls.$inferSelect;
export type AiAnswerSource = typeof aiAnswerSources.$inferSelect;
export type AiTrackingWeeklyRow = typeof aiTrackingWeekly.$inferSelect;
export type AiSpendAlert = typeof aiSpendAlerts.$inferSelect;
export type AiSpendDailyRow = typeof aiSpendDaily.$inferSelect;
export type AiSnapshot = typeof aiSnapshots.$inferSelect;
export type InsertAiSnapshot = typeof aiSnapshots.$inferInsert;
