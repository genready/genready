-- Marketing consent (GDPR). A person can tick one box at sign-up, or later on
-- the account page: "Email me product news and offers from GenReady." The time
-- of the consent and the exact text shown are stored on the user, so consent
-- can be proved. Both columns null means no consent. The box is unchecked by
-- default and a Google sign-in of an existing account never changes it.
--
-- Safe while the old code runs: both columns are nullable and the old code
-- never reads or writes them.
-- Rollback: ALTER TABLE users DROP COLUMN marketing_consent_at, DROP COLUMN marketing_consent_text;
--           (after the old code is back)
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_consent_at timestamp with time zone;
ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_consent_text varchar(200);
