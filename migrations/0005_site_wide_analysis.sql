CREATE TABLE "domains" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "hostname" varchar(253) NOT NULL,
  "display_name" text,
  "verification_status" varchar(16) NOT NULL DEFAULT 'unverified',
  "verification_method" varchar(8),
  "verification_token" varchar(64) NOT NULL,
  "verified_at" timestamptz,
  "last_verification_check" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT NOW(),
  "archived_at" timestamptz
);
CREATE INDEX "idx_domains_user_id" ON "domains" ("user_id");
CREATE INDEX "idx_domains_hostname" ON "domains" ("hostname");
CREATE UNIQUE INDEX "uq_domains_verified_hostname"
  ON "domains" ("hostname")
  WHERE verification_status = 'verified' AND archived_at IS NULL;

CREATE TABLE "site_analyses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "domain_id" uuid NOT NULL REFERENCES "domains"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "status" varchar(24) NOT NULL DEFAULT 'discovering',
  "error_message" text,
  "discovered_urls" jsonb,
  "selected_urls" jsonb,
  "sampled_urls" jsonb,
  "page_type_distribution" jsonb,
  "aggregate_scores" jsonb,
  "total_pages" integer NOT NULL DEFAULT 0,
  "completed_pages" integer NOT NULL DEFAULT 0,
  "failed_pages" integer NOT NULL DEFAULT 0,
  "started_at" timestamptz,
  "completed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX "idx_site_analyses_domain_id" ON "site_analyses" ("domain_id");
CREATE INDEX "idx_site_analyses_user_id" ON "site_analyses" ("user_id");
CREATE INDEX "idx_site_analyses_created_at" ON "site_analyses" ("created_at");

CREATE TABLE "site_analysis_pages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "site_analysis_id" uuid NOT NULL REFERENCES "site_analyses"("id") ON DELETE CASCADE,
  "analysis_report_id" uuid,
  "url" text NOT NULL,
  "page_type" varchar(24) NOT NULL,
  "weight" numeric(4,2) NOT NULL DEFAULT 1.0,
  "status" varchar(16) NOT NULL DEFAULT 'pending'
);
CREATE INDEX "idx_site_analysis_pages_site_id" ON "site_analysis_pages" ("site_analysis_id");
CREATE INDEX "idx_site_analysis_pages_report_id" ON "site_analysis_pages" ("analysis_report_id");

ALTER TABLE "analysis_reports"
  ADD COLUMN "domain_id" uuid REFERENCES "domains"("id") ON DELETE SET NULL;
CREATE INDEX "idx_analysis_reports_domain_id" ON "analysis_reports" ("domain_id");
