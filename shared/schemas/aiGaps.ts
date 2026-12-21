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
  jsonb,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { domains } from './domains';

/**
 * Tables of the AI visibility gap list, the briefs and Prove (phase 3b).
 * migrations/0032_ai_gaps.sql mirrors this file. Keep the two in step.
 */

/** The model check of one place. Shared by all sites. `own_site` is never stored. */
export const aiGapPlaces = pgTable('ai_gap_places', {
  placeKey: text('place_key').primaryKey(),
  /** 'article' | 'platform' | 'not_a_gap' */
  kindModel: varchar('kind_model', { length: 16 }),
  checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
});

/** One row per built week of a site, also for an empty list. */
export const aiGapBuilds = pgTable(
  'ai_gap_builds',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    builtAt: timestamp('built_at', { withTimezone: true }).notNull(),
    places: integer('places').notNull(),
  },
  (table) => [primaryKey({ columns: [table.domainId, table.weekStart] })],
);

/** The stored list of a week: one row per place. */
export const aiGapWeeks = pgTable(
  'ai_gap_weeks',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    placeKey: text('place_key').notNull(),
    /** See GAP_KINDS. */
    kind: varchar('kind', { length: 16 }).notNull(),
    rank: integer('rank').notNull(),
    answers: integer('answers').notNull(),
    promptIds: uuid('prompt_ids').array().notNull(),
    exampleUrls: text('example_urls').array().notNull(),
    title: text('title'),
    /** A short line on the card (phase 3d). */
    note: text('note'),
  },
  (table) => [primaryKey({ columns: [table.domainId, table.weekStart, table.placeKey] })],
);

/** An AI-written brief for one place. */
export const aiBriefs = pgTable(
  'ai_briefs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    placeKey: text('place_key').notNull(),
    /** See GAP_KINDS. */
    kind: varchar('kind', { length: 16 }).notNull(),
    title: text('title'),
    promptIds: uuid('prompt_ids').array().notNull(),
    exampleUrls: text('example_urls').array().notNull(),
    /** The brief text. Validated by briefContentSchema in shared/aiGapTypes.ts. */
    content: jsonb('content').notNull(),
    /** 'open' | 'done' | 'dismissed' | 'closed' (see BriefStatus) */
    status: varchar('status', { length: 16 }).notNull().default('open'),
    resultUrl: text('result_url'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    doneAt: timestamp('done_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_ai_briefs_domain_created').on(table.domainId, table.createdAt),
    uniqueIndex('uq_ai_briefs_domain_place_live')
      .on(table.domainId, table.placeKey)
      .where(sql`${table.status} IN ('open', 'done')`),
  ],
);

/** The weekly check of the page of a done brief (Prove, signal 1). */
export const aiBriefChecks = pgTable(
  'ai_brief_checks',
  {
    briefId: uuid('brief_id')
      .notNull()
      .references(() => aiBriefs.id, { onDelete: 'cascade' }),
    checkedOn: date('checked_on').notNull(),
    /** Null: the page could not be read. */
    named: boolean('named'),
    httpStatus: integer('http_status'),
    impressions: integer('impressions'),
  },
  (table) => [primaryKey({ columns: [table.briefId, table.checkedOn] })],
);
