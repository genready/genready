-- Fix #1: response_status type mismatch (varchar -> integer)
ALTER TABLE "security_logs" ALTER COLUMN "response_status" TYPE integer USING "response_status"::integer;
--> statement-breakpoint
-- Fix #2: Drop orphaned tables
DROP TABLE IF EXISTS "attack_patterns";
--> statement-breakpoint
DROP TABLE IF EXISTS "security_alerts";
--> statement-breakpoint
DROP TABLE IF EXISTS "app_settings";
--> statement-breakpoint
-- Fix #3: Drop ghost screenshot_data column
ALTER TABLE "analysis_reports" DROP COLUMN IF EXISTS "screenshot_data";
--> statement-breakpoint
-- Backfill any NULL timestamps before adding NOT NULL constraints
UPDATE "articles" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "articles" SET "updated_at" = NOW() WHERE "updated_at" IS NULL;
--> statement-breakpoint
UPDATE "password_reset_tokens" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "sessions" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "users" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "users" SET "updated_at" = NOW() WHERE "updated_at" IS NULL;
--> statement-breakpoint
UPDATE "analysis_reports" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "analysis_reports" SET "updated_at" = NOW() WHERE "updated_at" IS NULL;
--> statement-breakpoint
UPDATE "ip_blocks" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "ip_blocks" SET "updated_at" = NOW() WHERE "updated_at" IS NULL;
--> statement-breakpoint
UPDATE "security_logs" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "ai_prompts" SET "created_at" = NOW() WHERE "created_at" IS NULL;
--> statement-breakpoint
UPDATE "ai_prompts" SET "updated_at" = NOW() WHERE "updated_at" IS NULL;
--> statement-breakpoint
-- Fix #5-7: Add NOT NULL constraints, fix FK onDelete, add FK reference
ALTER TABLE "api_usage_log" DROP CONSTRAINT "api_usage_log_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "articles" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "articles" ALTER COLUMN "updated_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "updated_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "analysis_reports" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "analysis_reports" ALTER COLUMN "updated_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ip_blocks" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ip_blocks" ALTER COLUMN "updated_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "security_logs" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_prompts" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_prompts" ALTER COLUMN "updated_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_usage_log" ADD CONSTRAINT "api_usage_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_report_id_analysis_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."analysis_reports"("id") ON DELETE set null ON UPDATE no action;