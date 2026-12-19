-- Sized plans (phase 3c). Three nullable columns, no default, no backfill.
--
-- domains.paused_at:  set when a site is over the plan limit. Null means active.
-- users.site_pick:    the sites the user chose to keep active. Null means no pick.
-- users.trial_ends_at: end of the first trial of the account. It stays after the
--                     trial, so not null means the account used its trial.
--
-- Safe while the old code runs: only new nullable columns, the old code never
-- reads or writes them.
-- Rollback (after the old code is back):
--   ALTER TABLE domains DROP COLUMN paused_at;
--   ALTER TABLE users DROP COLUMN site_pick;
--   ALTER TABLE users DROP COLUMN trial_ends_at;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/domains.ts and shared/schemas/auth.ts, so a later push sees
-- no difference.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE domains ADD COLUMN IF NOT EXISTS paused_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS site_pick uuid[];
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz;
