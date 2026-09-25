-- OAuth 2.1 for the MCP server, so a client like the claude.ai connector can
-- be authorized by its owner instead of being handed an API key to paste.
--
-- Two new tables, nothing existing touched. Both store only hashes: a leaked
-- database must not hand anybody a working code or token.
--
-- See docs/superpowers/specs/2026-09-14-agent-fix-loop-design.md.
CREATE TABLE IF NOT EXISTS "oauth_authorization_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "code_hash" varchar(64) NOT NULL UNIQUE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "client_id" text NOT NULL,
  "client_name" varchar(120),
  "redirect_uri" text NOT NULL,
  "code_challenge" varchar(128) NOT NULL,
  "resource" text,
  "scopes" jsonb NOT NULL,
  "used_at" timestamptz,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "idx_oauth_codes_expires_at"
  ON "oauth_authorization_codes" ("expires_at");

CREATE TABLE IF NOT EXISTS "oauth_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "token_hash" varchar(64) NOT NULL UNIQUE,
  "kind" varchar(16) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "client_id" text NOT NULL,
  "client_name" varchar(120),
  "scopes" jsonb NOT NULL,
  "audience" text,
  "grant_id" uuid NOT NULL,
  "revoked_at" timestamptz,
  "last_used_at" timestamptz,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT NOW()
);

-- Listing and revoking everything one person connected.
CREATE INDEX IF NOT EXISTS "idx_oauth_tokens_user"
  ON "oauth_tokens" ("user_id", "revoked_at");

-- Revoking a whole grant at once when a refresh token is replayed.
CREATE INDEX IF NOT EXISTS "idx_oauth_tokens_grant" ON "oauth_tokens" ("grant_id");

CREATE INDEX IF NOT EXISTS "idx_oauth_tokens_expires_at" ON "oauth_tokens" ("expires_at");
