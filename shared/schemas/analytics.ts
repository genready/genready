import { sql } from 'drizzle-orm';
import { pgTable, bigserial, uuid, varchar, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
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
