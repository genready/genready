-- Fresh scans a user deleted on the day they were made. The daily fair-use
-- cap (scans_per_day_per_user) counts a user's non-cached reports, so without
-- these a deleted report gave its scan back and the cap could be bypassed by
-- deleting reports.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/reports.ts.
-- In production the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS deleted_scan_tombstones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scanned_at timestamptz NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deleted_scan_tombstones_user_scanned
  ON deleted_scan_tombstones (user_id, scanned_at);
