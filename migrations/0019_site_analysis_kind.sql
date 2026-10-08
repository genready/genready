-- Site analysis runs gain a kind: 'full' (the weekly site analysis) or
-- 'rescan' (re-checking the pages behind an issue after a fix). Only full runs
-- count toward the weekly limit; rescans have their own daily cap.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/domains.ts.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE site_analyses ADD COLUMN IF NOT EXISTS kind varchar(16) NOT NULL DEFAULT 'full';
