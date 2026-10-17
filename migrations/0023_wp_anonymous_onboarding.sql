-- WordPress onboarding v2: scans without an account, accounts the plugin
-- creates, and the 'wordpress' verification method.
-- Spec: docs/superpowers/specs/2026-10-16-wordpress-onboarding-v2-design.md
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/.
-- In production the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS wp_anonymous_scans (
  report_id uuid PRIMARY KEY REFERENCES analysis_reports(id) ON DELETE CASCADE,
  host varchar(253) NOT NULL,
  token_hash varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_wp_anonymous_scans_token_hash ON wp_anonymous_scans (token_hash);
CREATE INDEX IF NOT EXISTS idx_wp_anonymous_scans_created_at ON wp_anonymous_scans (created_at);

ALTER TABLE users ADD COLUMN IF NOT EXISTS created_via varchar(32);
ALTER TABLE users ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_users_unclaimed_wordpress ON users (created_at)
  WHERE created_via = 'wordpress' AND claimed_at IS NULL;

ALTER TABLE domains ALTER COLUMN verification_method TYPE varchar(16);
