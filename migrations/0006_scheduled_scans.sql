CREATE TABLE "scheduled_scans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "url" text NOT NULL,
  "cadence" varchar(8) NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "email_notify" boolean NOT NULL DEFAULT true,
  "next_run_at" timestamptz NOT NULL,
  "last_run_at" timestamptz,
  "last_report_id" uuid REFERENCES "analysis_reports"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT NOW(),
  "updated_at" timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX "idx_scheduled_scans_user_id" ON "scheduled_scans" ("user_id");
CREATE INDEX "idx_scheduled_scans_next_run" ON "scheduled_scans" ("next_run_at", "enabled");
