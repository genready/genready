-- Regression email (phase 1c). A paid user gets one email when a finding they
-- had verified regresses. To keep the email free of noise, a finding stores the
-- rule version it was verified under (verified_rule_version, null counts as 1),
-- and the time it last became regressed (regressed_at). A person can turn the
-- email off with the one-click link in it (users.regression_emails, on by
-- default).
--
-- Safe while the old code runs: the two findings columns are nullable and the
-- users column has a default, and the old code never reads or writes them.
-- Rollback: ALTER TABLE findings DROP COLUMN verified_rule_version, DROP COLUMN regressed_at;
--           ALTER TABLE users DROP COLUMN regression_emails;
--           (after the old code is back)
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE findings ADD COLUMN IF NOT EXISTS verified_rule_version integer;
ALTER TABLE findings ADD COLUMN IF NOT EXISTS regressed_at timestamp with time zone;
ALTER TABLE users ADD COLUMN IF NOT EXISTS regression_emails boolean NOT NULL DEFAULT true;
