-- Rescans record the issue they re-check, the run they merged into and each
-- re-scanned page's state before the re-scan, so the re-scan page can show
-- "fixed" or "still failing" per page. Shape: RescanOf in shared/rescan.ts.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/domains.ts.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE site_analyses ADD COLUMN IF NOT EXISTS rescan_of jsonb;
