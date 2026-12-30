-- The free AI snapshot can start from one page report, also from the report of a
-- visitor, which has no owner. report_id names that report: its page gives the
-- prompts. notified_at is set when the job claims the email of the result.
--
-- Safe while the old code runs: 2 new nullable columns that it never reads.
-- Rollback (after the old code is back):
--   ALTER TABLE ai_snapshots DROP COLUMN report_id, DROP COLUMN notified_at;
--
-- The DDL is idempotent and mirrors shared/schemas/aiTracking.ts. In production
-- the schema is applied by `drizzle-kit push`.

ALTER TABLE ai_snapshots ADD COLUMN IF NOT EXISTS report_id uuid
  REFERENCES analysis_reports(id) ON DELETE SET NULL;
ALTER TABLE ai_snapshots ADD COLUMN IF NOT EXISTS notified_at timestamp with time zone;
