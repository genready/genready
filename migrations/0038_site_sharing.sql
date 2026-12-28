-- The public link of a site report: domains.shared_at is set while the owner
-- shares the site. Null keeps the site private, so every site of today stays
-- private.
--
-- Safe while the old code runs: one new nullable column, the old code never
-- reads it.
-- Rollback (after the old code is back):
--   ALTER TABLE domains DROP COLUMN shared_at;
--
-- The DDL is idempotent and mirrors shared/schemas/domains.ts. In production
-- the schema is applied by `drizzle-kit push`.

ALTER TABLE domains ADD COLUMN IF NOT EXISTS shared_at timestamp with time zone;
