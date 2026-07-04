CREATE TABLE IF NOT EXISTS "report_unlocks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "domain" varchar(255) NOT NULL,
  "granted_at" timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT "report_unlocks_user_domain_unique" UNIQUE ("user_id", "domain")
);
CREATE INDEX IF NOT EXISTS "idx_report_unlocks_user_granted"
  ON "report_unlocks" ("user_id", "granted_at");

ALTER TABLE "analysis_reports"
  ADD COLUMN IF NOT EXISTS "from_cache" boolean NOT NULL DEFAULT false;

-- trial_api_credits column retired; dropped in a later cleanup migration
-- (see migrations/0003_trial_api_credits.sql). Free/paid keys now use a
-- real monthly apiCreditsPerMonth allowance instead of a one-time grant.
-- Column intentionally left in place here in case of rollback.
