import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  timestamp,
  uuid,
  integer,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { apiKeys } from './api';

/**
 * What we know about one problem, across every scan of it.
 *
 * A report is a snapshot; this is the memory. An agent that fixed robots.txt
 * yesterday can come back tomorrow, in a new session with no context, and see
 * that the fix is still holding - or that it regressed.
 *
 * Identity is the fingerprint from server/services/findings/fingerprint.ts,
 * which is built from the rule and the target and deliberately excludes
 * measured values, so a score drifting does not create a second row.
 *
 * `owner_key` groups findings by what they are about: `domain:<uuid>` when the
 * URL belongs to a monitored domain, `origin:https://example.com` otherwise.
 * One-off scans of a site therefore accumulate history even before the owner
 * adds it as a domain. `target_key` then narrows that group to one page, which
 * is what keeps a scan of one page from drawing conclusions about another.
 *
 * Row count is bounded by pages times rules, and a re-scan of an unchanged page
 * rewrites only unindexed columns, so Postgres can keep those updates on the
 * same heap page.
 */
export const findings = pgTable(
  'findings',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ownerKey: varchar('owner_key', { length: 300 }).notNull(),
    fingerprint: varchar('fingerprint', { length: 80 }).notNull(),
    /** The hashed scan target: which page, or the site. Fixed width, so it indexes. */
    targetKey: varchar('target_key', { length: 80 }).notNull(),
    ruleId: varchar('rule_id', { length: 80 }).notNull(),
    metric: varchar('metric', { length: 120 }).notNull(),
    category: varchar('category', { length: 24 }).notNull(),
    severity: varchar('severity', { length: 16 }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('open'),
    /** Why it was ignored, or why a status was set by hand. Required to ignore. */
    reason: text('reason'),
    /** An ignore expires here; null means it holds until someone changes it. */
    ignoredUntil: timestamp('ignored_until', { withTimezone: true }),
    scopeLevel: varchar('scope_level', { length: 16 }).notNull().default('page'),
    /** One URL a person can open. The full list lives in the report. */
    primaryUrl: text('primary_url'),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    /** When a check last confirmed it fixed, not when we last looked. */
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
    /** Rule version when this finding became verified; null counts as 1. */
    verifiedRuleVersion: integer('verified_rule_version'),
    /** When the status last changed to regressed. */
    regressedAt: timestamp('regressed_at', { withTimezone: true }),
    lastSeenReportId: uuid('last_seen_report_id'),
    /** The key that last changed the status by hand, for an audit trail. */
    updatedByApiKeyId: uuid('updated_by_api_key_id').references(() => apiKeys.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    // One row per problem per owner. The reconciler upserts on this, and its
    // leading (user_id, owner_key) also serves a whole-owner read.
    uniqueIndex('uq_findings_owner_fingerprint').on(
      table.userId,
      table.ownerKey,
      table.fingerprint,
    ),
    // The reconciler's hot path: everything we know about the page being scanned.
    index('idx_findings_owner_target').on(table.userId, table.ownerKey, table.targetKey),
  ],
);

export type FindingRow = typeof findings.$inferSelect;
