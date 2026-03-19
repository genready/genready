-- Migration: Unify PK types from varchar to native uuid
-- All existing values are confirmed valid UUIDs
-- Runs in a single transaction for atomicity

BEGIN;

-- ============================================================
-- 1. DROP all FK constraints that reference columns we're changing
-- ============================================================

-- FKs referencing users.id
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_user_id_users_id_fk";
ALTER TABLE "password_reset_tokens" DROP CONSTRAINT "password_reset_tokens_user_id_users_id_fk";
ALTER TABLE "articles" DROP CONSTRAINT "articles_author_id_users_id_fk";
ALTER TABLE "security_logs" DROP CONSTRAINT "security_logs_user_id_users_id_fk";
ALTER TABLE "security_logs" DROP CONSTRAINT "security_logs_resolved_by_users_id_fk";
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_user_id_users_id_fk";
ALTER TABLE "api_usage_log" DROP CONSTRAINT "api_usage_log_user_id_users_id_fk";
ALTER TABLE "api_webhooks" DROP CONSTRAINT "api_webhooks_user_id_users_id_fk";
ALTER TABLE "analysis_reports" DROP CONSTRAINT "analysis_reports_user_id_users_id_fk";

-- FKs referencing articles.id (via analysis_reports.id which is already uuid)
-- webhook_deliveries.report_id -> analysis_reports.id is already uuid, no change needed

-- ============================================================
-- 2. ALTER all PK columns from varchar to uuid
-- ============================================================

ALTER TABLE "users" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;
ALTER TABLE "sessions" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;
ALTER TABLE "articles" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;
ALTER TABLE "ai_prompts" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;
ALTER TABLE "ip_blocks" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;
ALTER TABLE "security_logs" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;
ALTER TABLE "password_reset_tokens" ALTER COLUMN "id" SET DATA TYPE uuid USING "id"::uuid;

-- ============================================================
-- 3. ALTER all FK columns from varchar to uuid
-- ============================================================

ALTER TABLE "sessions" ALTER COLUMN "user_id" SET DATA TYPE uuid USING "user_id"::uuid;
ALTER TABLE "password_reset_tokens" ALTER COLUMN "user_id" SET DATA TYPE uuid USING "user_id"::uuid;
ALTER TABLE "articles" ALTER COLUMN "author_id" SET DATA TYPE uuid USING "author_id"::uuid;
ALTER TABLE "security_logs" ALTER COLUMN "user_id" SET DATA TYPE uuid USING "user_id"::uuid;
ALTER TABLE "security_logs" ALTER COLUMN "resolved_by" SET DATA TYPE uuid USING "resolved_by"::uuid;
ALTER TABLE "api_keys" ALTER COLUMN "user_id" SET DATA TYPE uuid USING "user_id"::uuid;
ALTER TABLE "api_usage_log" ALTER COLUMN "user_id" SET DATA TYPE uuid USING "user_id"::uuid;
ALTER TABLE "api_webhooks" ALTER COLUMN "user_id" SET DATA TYPE uuid USING "user_id"::uuid;
ALTER TABLE "analysis_reports" ALTER COLUMN "user_id" SET DATA TYPE uuid USING "user_id"::uuid;

-- ============================================================
-- 4. RE-CREATE all FK constraints
-- ============================================================

ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
ALTER TABLE "api_usage_log" ADD CONSTRAINT "api_usage_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
ALTER TABLE "api_webhooks" ADD CONSTRAINT "api_webhooks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
ALTER TABLE "analysis_reports" ADD CONSTRAINT "analysis_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;

COMMIT;
