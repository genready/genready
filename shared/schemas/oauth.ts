import { sql } from 'drizzle-orm';
import { pgTable, text, varchar, timestamp, uuid, index, jsonb } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { domains } from './domains';

/**
 * An authorization code, in flight between the consent screen and the token
 * exchange.
 *
 * Short-lived and single-use. The row records everything the exchange has to
 * check: the PKCE challenge, the exact redirect_uri the code was issued for,
 * the resource the token will be bound to, and the scopes the user actually
 * approved. Taking any of those from the token request instead would let a
 * caller change the terms after the user agreed to them.
 *
 * Only the hash of the code is stored. A leaked database should not hand
 * anybody a working code.
 */
export const oauthAuthorizationCodes = pgTable(
  'oauth_authorization_codes',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    codeHash: varchar('code_hash', { length: 64 }).notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The client's metadata document URL, which is its identity. */
    clientId: text('client_id').notNull(),
    /**
     * The name shown on the consent screen, kept as it was when approved.
     * Re-fetching it later would show whatever the client says today, and
     * would break the list whenever the client's own server is down.
     */
    clientName: varchar('client_name', { length: 120 }),
    redirectUri: text('redirect_uri').notNull(),
    /** base64url SHA-256. Only S256 is accepted, so the method is not stored. */
    codeChallenge: varchar('code_challenge', { length: 128 }).notNull(),
    /** RFC 8707: what the token will be valid for. */
    resource: text('resource'),
    scopes: jsonb('scopes').notNull(),
    /**
     * Set for a WordPress grant: the token works for this one site only, so a
     * broken-into client site cannot read the agency's other sites.
     */
    domainId: uuid('domain_id').references(() => domains.id, { onDelete: 'cascade' }),
    /** Set when exchanged, so a replay is detectable rather than merely failing. */
    usedAt: timestamp('used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [index('idx_oauth_codes_expires_at').on(table.expiresAt)],
);

/**
 * An issued access or refresh token.
 *
 * Opaque and random rather than a JWT, because revocation has to be immediate:
 * someone disconnecting an app from claude.ai expects it to stop working, not
 * to keep working until a signature expires. Stored as a hash for the same
 * reason as the codes.
 */
export const oauthTokens = pgTable(
  'oauth_tokens',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
    /** 'access' or 'refresh'. */
    kind: varchar('kind', { length: 16 }).notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    /** As shown on the consent screen. See the note on the codes table. */
    clientName: varchar('client_name', { length: 120 }),
    scopes: jsonb('scopes').notNull(),
    /**
     * Set for a WordPress grant: the token works for this one site only, so a
     * broken-into client site cannot read the agency's other sites.
     */
    domainId: uuid('domain_id').references(() => domains.id, { onDelete: 'cascade' }),
    /**
     * Who this token is for. The MCP server must refuse a token minted for
     * somewhere else, which is the audience check RFC 8707 exists for.
     */
    audience: text('audience'),
    /** Ties a refresh token to the access token it can replace. */
    grantId: uuid('grant_id').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    // Listing and revoking everything a user connected.
    index('idx_oauth_tokens_user').on(table.userId, table.revokedAt),
    // Revoking a whole grant when a refresh token is replayed.
    index('idx_oauth_tokens_grant').on(table.grantId),
    index('idx_oauth_tokens_expires_at').on(table.expiresAt),
  ],
);

/**
 * A grant that was revoked. Revoking also marks the grant's token rows, but a
 * refresh in flight can insert its new pair after that update, so every use
 * of a token checks this table too (security audit run-3). A row goes when
 * the grant has no token rows left.
 */
export const oauthRevokedGrants = pgTable('oauth_revoked_grants', {
  grantId: uuid('grant_id').primaryKey(),
  revokedAt: timestamp('revoked_at', { withTimezone: true })
    .notNull()
    .default(sql`NOW()`),
});

export type OAuthAuthorizationCodeRow = typeof oauthAuthorizationCodes.$inferSelect;
export type OAuthTokenRow = typeof oauthTokens.$inferSelect;
