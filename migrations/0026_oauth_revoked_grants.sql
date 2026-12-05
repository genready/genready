-- A grant that was revoked (Disconnect, POST /oauth/revoke, refresh token
-- reuse, the Google sign-in clean-up). Revoking also marks the grant's token
-- rows, but a refresh in flight could insert its new pair after that update,
-- and the app kept access. Every use of a token now checks this table too
-- (security audit run-3). purgeExpiredOAuthRows removes a row when the grant
-- has no token rows left.
--
-- Safe while the old code runs: it never reads or writes the table.
-- Rollback: DROP TABLE oauth_revoked_grants; (after the old code is back)
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/.
-- In production the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS oauth_revoked_grants (
  grant_id uuid PRIMARY KEY,
  revoked_at timestamp with time zone NOT NULL DEFAULT NOW()
);
