import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  boolean,
  timestamp,
  uuid,
  index,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { analysisReports } from './reports';

export const scheduledScans = pgTable(
  'scheduled_scans',
  {
    id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    cadence: varchar('cadence', { length: 8 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    emailNotify: boolean('email_notify').notNull().default(true),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastReportId: uuid('last_report_id').references(() => analysisReports.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`NOW()`),
  },
  (table) => [
    index('idx_scheduled_scans_user_id').on(table.userId),
    index('idx_scheduled_scans_next_run').on(table.nextRunAt, table.enabled),
  ],
);

export type ScheduledScan = typeof scheduledScans.$inferSelect;
export type InsertScheduledScan = typeof scheduledScans.$inferInsert;
