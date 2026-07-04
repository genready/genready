import { sql } from 'drizzle-orm';
import { pgTable, varchar, timestamp, uuid, index, unique } from 'drizzle-orm/pg-core';
import { users } from './auth';

/** First-full-report grants: one fully unlocked report per (user, domain). */
export const reportUnlocks = pgTable(
  'report_unlocks',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    domain: varchar('domain', { length: 255 }).notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    unique('report_unlocks_user_domain_unique').on(table.userId, table.domain),
    index('idx_report_unlocks_user_granted').on(table.userId, table.grantedAt),
  ],
);

export type ReportUnlock = typeof reportUnlocks.$inferSelect;
