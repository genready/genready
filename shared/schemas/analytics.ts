import { sql } from 'drizzle-orm';
import {
  pgTable,
  bigserial,
  boolean,
  integer,
  uuid,
  varchar,
  jsonb,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { users } from './auth';

export const appEvents = pgTable(
  'app_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    sessionId: varchar('session_id', { length: 64 }),
    eventType: varchar('event_type', { length: 50 }).notNull(),
    eventData: jsonb('event_data'),
    ipAddress: varchar('ip_address', { length: 45 }),
    userAgent: varchar('user_agent', { length: 500 }),
    /** person, agent, bot or internal (server/services/traffic.ts). Null in rows from before 2027. */
    traffic: varchar('traffic', { length: 10 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_app_events_user_id').on(table.userId),
    index('idx_app_events_session_id').on(table.sessionId),
    index('idx_app_events_event_type').on(table.eventType),
    index('idx_app_events_created_at').on(table.createdAt),
    index('idx_app_events_type_created').on(table.eventType, table.createdAt),
  ],
);

export type AppEvent = typeof appEvents.$inferSelect;
export type InsertAppEvent = typeof appEvents.$inferInsert;

/**
 * When an account started, changed its plan, paid first, was cancelled and went
 * away (server/services/accountHistory.ts). It has no time limit, and a row
 * stays without the user when the account is deleted. Never a comment, a name
 * or an address.
 */
export const accountHistory = pgTable(
  'account_history',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** signup, plan_changed, first_payment, cancel_scheduled, cancel_undone or deleted. */
    kind: varchar('kind', { length: 24 }).notNull(),
    fromPlan: varchar('from_plan', { length: 20 }),
    toPlan: varchar('to_plan', { length: 20 }),
    trial: boolean('trial'),
    /** Plan changes and deletions: did the account pay before? */
    paid: boolean('paid'),
    /** The method of a sign-up, the reason of a cancellation, or who deleted the account. */
    detail: varchar('detail', { length: 32 }),
    accountAgeDays: integer('account_age_days'),
    daysOnPlan: integer('days_on_plan'),
    /** Deletions only. */
    finishedScans: integer('finished_scans'),
    internal: boolean('internal').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_account_history_user').on(table.userId),
    index('idx_account_history_kind_created').on(table.kind, table.createdAt),
  ],
);
