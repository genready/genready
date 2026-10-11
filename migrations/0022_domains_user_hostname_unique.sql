-- One live row per account and hostname, so two WordPress connects racing for
-- the same site cannot both add it. ensureDomainForUser inserts with
-- ON CONFLICT DO NOTHING on this index and then reads the existing row.
--
-- Partial on purpose: archived rows may repeat a hostname (an account can
-- remove a site and add it again). Production had 0 duplicate live pairs on
-- 2026-10-11, so the index builds; a full index would fail on archived rows.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/.
-- In production the schema is applied by `drizzle-kit push`.

CREATE UNIQUE INDEX IF NOT EXISTS uq_domains_user_hostname ON domains (user_id, hostname) WHERE archived_at IS NULL;
