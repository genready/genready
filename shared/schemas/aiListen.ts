import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  timestamp,
  uuid,
  integer,
  date,
  jsonb,
  index,
  primaryKey,
  unique,
} from 'drizzle-orm/pg-core';
import { domains } from './domains';
import type { Selection } from '../listen';

/**
 * Tables of Listen (phase 3d). migrations/0035_ai_listen.sql mirrors this
 * file. Keep the two in step.
 */

/** One row per site and week: the Bright Data snapshots, the selection and the counts. */
export const aiListenJobs = pgTable(
  'ai_listen_jobs',
  {
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    topics: text('topics').array().notNull(),
    /** See ListenJobStatus in shared/listen.ts. */
    status: varchar('status', { length: 16 }).notNull().default('waiting'),
    snapshots: jsonb('snapshots')
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** The model output after the rules. Null until the selection step. */
    selection: jsonb('selection').$type<Selection>(),
    counts: jsonb('counts')
      .notNull()
      .default(sql`'{}'::jsonb`),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    error: varchar('error', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.domainId, table.weekStart] }),
    index('idx_ai_listen_jobs_status').on(table.status, table.leaseUntil),
  ],
);

/** The posts that the cards read. No author name, user id or avatar is stored. */
export const aiListenPosts = pgTable(
  'ai_listen_posts',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    /** 'reddit' | 'x' (see ListenSource) */
    source: varchar('source', { length: 8 }).notNull(),
    url: text('url').notNull(),
    /** AI answers that cite the post. 0 for a discovered post. */
    citedAnswers: integer('cited_answers').notNull().default(0),
    community: varchar('community', { length: 64 }),
    title: text('title'),
    excerpt: text('excerpt'),
    score: integer('score'),
    comments: integer('comments'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    topic: text('topic'),
    topComments: jsonb('top_comments'),
  },
  (table) => [
    unique('uq_ai_listen_posts_domain_week_url').on(table.domainId, table.weekStart, table.url),
  ],
);
