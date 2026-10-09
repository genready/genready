-- WordPress plugin: one-site credentials and the "connected through
-- WordPress" label. Spec: docs/superpowers/specs/2026-10-08-wordpress-plugin-design.md
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE oauth_authorization_codes ADD COLUMN IF NOT EXISTS domain_id uuid REFERENCES domains(id) ON DELETE CASCADE;
ALTER TABLE oauth_tokens ADD COLUMN IF NOT EXISTS domain_id uuid REFERENCES domains(id) ON DELETE CASCADE;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS domain_id uuid REFERENCES domains(id) ON DELETE CASCADE;
ALTER TABLE domains ADD COLUMN IF NOT EXISTS connected_via varchar(32);
ALTER TABLE domains ADD COLUMN IF NOT EXISTS plugin_version varchar(32);
ALTER TABLE domains ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
