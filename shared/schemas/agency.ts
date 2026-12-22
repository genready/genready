import { sql } from 'drizzle-orm';
import {
  pgTable,
  varchar,
  timestamp,
  uuid,
  index,
  uniqueIndex,
  unique,
  check,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { domains } from './domains';

/**
 * Tables of the agency features (phase 3e): team seats and client logins.
 * migrations/0036_agency.sql mirrors this file. Keep the two in step.
 */

/** A client of an agency. The name is unique per owner without case. */
export const clients = pgTable(
  'clients',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [uniqueIndex('uq_clients_owner_name').on(table.ownerId, sql`lower(${table.name})`)],
);

/** A user in the account of an owner: a team seat or a client login. One team for one user. */
export const accountMembers = pgTable(
  'account_members',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 'member' | 'client' (see MemberRole in shared/ee/agency.ts) */
    role: varchar('role', { length: 16 }).notNull(),
    /** Set for a client login, null for a team seat. */
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'cascade' }),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_account_members_owner_id').on(table.ownerId),
    index('idx_account_members_client_id').on(table.clientId),
    check('account_members_role_check', sql`${table.role} IN ('member', 'client')`),
    check(
      'account_members_client_check',
      sql`(${table.role} = 'client') = (${table.clientId} IS NOT NULL)`,
    ),
    check('account_members_not_self_check', sql`${table.userId} <> ${table.ownerId}`),
  ],
);

/** The sites that a client can see. One site has one client. */
export const clientSites = pgTable(
  'client_sites',
  {
    domainId: uuid('domain_id')
      .primaryKey()
      .references(() => domains.id, { onDelete: 'cascade' }),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
  },
  (table) => [index('idx_client_sites_client_id').on(table.clientId)],
);

/** An invite to a team or to a client. Only the hash of the token is stored. */
export const accountInvites = pgTable(
  'account_invites',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Lower case. */
    email: varchar('email', { length: 255 }).notNull(),
    /** 'member' | 'client' (see MemberRole in shared/ee/agency.ts) */
    role: varchar('role', { length: 16 }).notNull(),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    unique('account_invites_token_hash_unique').on(table.tokenHash),
    uniqueIndex('uq_account_invites_open')
      .on(table.ownerId, table.email)
      .where(sql`${table.acceptedAt} IS NULL`),
    index('idx_account_invites_client_id').on(table.clientId),
    check('account_invites_role_check', sql`${table.role} IN ('member', 'client')`),
    check(
      'account_invites_client_check',
      sql`(${table.role} = 'client') = (${table.clientId} IS NOT NULL)`,
    ),
    check('account_invites_email_lower_check', sql`${table.email} = lower(${table.email})`),
  ],
);

export type Client = typeof clients.$inferSelect;
export type AccountMember = typeof accountMembers.$inferSelect;
export type ClientSite = typeof clientSites.$inferSelect;
export type AccountInvite = typeof accountInvites.$inferSelect;
