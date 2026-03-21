CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"key_prefix" varchar(12) NOT NULL,
	"name" varchar(100) NOT NULL,
	"scopes" text[] DEFAULT '{analyze,report:read,report:list,usage:read}' NOT NULL,
	"last_used_at" timestamp with time zone,
	"last_ip" varchar(45),
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "api_usage_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"api_key_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" varchar(100) NOT NULL,
	"method" varchar(10) NOT NULL,
	"status_code" smallint NOT NULL,
	"response_time_ms" integer NOT NULL,
	"ip" varchar(45),
	"user_agent" varchar(500),
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" varchar(500) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"content" text NOT NULL,
	"excerpt" varchar(500),
	"category" varchar(20) NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"author_id" uuid,
	"featured_image" text,
	"meta_title" varchar(200),
	"meta_description" varchar(500),
	"metric_key" varchar(80),
	"view_count" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "articles_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "password_reset_tokens_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" varchar(30),
	"password" text,
	"google_id" varchar(30),
	"email" varchar(255) NOT NULL,
	"name" varchar(255) NOT NULL,
	"avatar" text,
	"role" varchar(20) DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_google_id_unique" UNIQUE("google_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "analysis_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"session_id" varchar(64),
	"url" text NOT NULL,
	"status" varchar(20) DEFAULT 'processing' NOT NULL,
	"error_message" text,
	"deterministic_data" jsonb,
	"llm_data" jsonb,
	"final_scores" jsonb,
	"extracted_text" text,
	"markdown_content" text,
	"screenshot_url" text,
	"ai_prompt_results" jsonb,
	"ai_prompt_positions" jsonb,
	"cleaned_html" text,
	"readability_markdown" text,
	"content_author" text,
	"content_published_date" timestamp with time zone,
	"content_last_updated_date" timestamp with time zone,
	"readability_static_markdown" text,
	"content_hash" varchar(64),
	"current_stage" text,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ip_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ip_address" varchar(45) NOT NULL,
	"is_blocked" boolean DEFAULT false NOT NULL,
	"violations" jsonb DEFAULT '[]'::jsonb,
	"first_violation_at" timestamp with time zone,
	"last_violation_at" timestamp with time zone,
	"blocked_at" timestamp with time zone,
	"blocked_until" timestamp with time zone,
	"blocked_reason" text,
	"violation_count" integer DEFAULT 0 NOT NULL,
	"severity" varchar(20) DEFAULT 'low',
	"notes" text,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "ip_blocks_ip_address_unique" UNIQUE("ip_address")
);
--> statement-breakpoint
CREATE TABLE "security_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_type" varchar(50) NOT NULL,
	"severity" varchar(20) NOT NULL,
	"ip_address" varchar(45),
	"user_id" uuid,
	"user_agent" text,
	"request_method" varchar(10),
	"request_path" text,
	"request_body" jsonb,
	"request_headers" jsonb,
	"response_status" smallint,
	"error_message" text,
	"metadata" jsonb,
	"attack_pattern" text,
	"threat_score" integer,
	"is_resolved" boolean DEFAULT false NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text NOT NULL,
	"prompt" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "ai_prompts_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "api_webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"api_key_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"url" varchar(2048) NOT NULL,
	"secret" varchar(256) NOT NULL,
	"events" text[] DEFAULT '{report.completed}' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_delivery_at" timestamp with time zone,
	"last_delivery_status" smallint,
	"fail_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"webhook_id" uuid NOT NULL,
	"event" varchar(50) NOT NULL,
	"report_id" uuid,
	"payload" jsonb NOT NULL,
	"status_code" smallint,
	"response_body" varchar(1000),
	"attempt" smallint DEFAULT 1 NOT NULL,
	"delivered_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"duration_ms" integer,
	"next_retry_at" timestamp with time zone,
	"retry_count" smallint DEFAULT 0 NOT NULL,
	"delivery_status" varchar(20) DEFAULT 'delivered' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_usage_log" ADD CONSTRAINT "api_usage_log_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_usage_log" ADD CONSTRAINT "api_usage_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_reports" ADD CONSTRAINT "analysis_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_webhooks" ADD CONSTRAINT "api_webhooks_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_webhooks" ADD CONSTRAINT "api_webhooks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhook_id_api_webhooks_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."api_webhooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_report_id_analysis_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."analysis_reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_api_keys_user_id" ON "api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_api_keys_key_hash" ON "api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "idx_api_keys_key_prefix" ON "api_keys" USING btree ("key_prefix");--> statement-breakpoint
CREATE INDEX "idx_api_usage_log_api_key_created" ON "api_usage_log" USING btree ("api_key_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_api_usage_log_user_created" ON "api_usage_log" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_articles_category_status" ON "articles" USING btree ("category","status");--> statement-breakpoint
CREATE INDEX "idx_articles_published_at" ON "articles" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "idx_articles_author_id" ON "articles" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "idx_articles_metric_key" ON "articles" USING btree ("metric_key");--> statement-breakpoint
CREATE INDEX "idx_password_reset_tokens_expires_at" ON "password_reset_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_password_reset_tokens_user_id" ON "password_reset_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_user_id" ON "analysis_reports" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_session_id" ON "analysis_reports" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_created_at" ON "analysis_reports" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_user_id_created_at" ON "analysis_reports" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_session_id_user_id" ON "analysis_reports" USING btree ("session_id","user_id");--> statement-breakpoint
CREATE INDEX "idx_ip_blocks_is_blocked" ON "ip_blocks" USING btree ("is_blocked");--> statement-breakpoint
CREATE INDEX "idx_ip_blocks_last_violation_at" ON "ip_blocks" USING btree ("last_violation_at");--> statement-breakpoint
CREATE INDEX "idx_security_logs_event_type" ON "security_logs" USING btree ("event_type");--> statement-breakpoint
CREATE INDEX "idx_security_logs_severity" ON "security_logs" USING btree ("severity");--> statement-breakpoint
CREATE INDEX "idx_security_logs_ip_address" ON "security_logs" USING btree ("ip_address");--> statement-breakpoint
CREATE INDEX "idx_security_logs_created_at" ON "security_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_security_logs_user_id" ON "security_logs" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_security_logs_is_resolved" ON "security_logs" USING btree ("is_resolved");--> statement-breakpoint
CREATE INDEX "idx_security_logs_severity_created_at" ON "security_logs" USING btree ("severity","created_at");--> statement-breakpoint
CREATE INDEX "idx_api_webhooks_api_key_id" ON "api_webhooks" USING btree ("api_key_id");--> statement-breakpoint
CREATE INDEX "idx_api_webhooks_user_id" ON "api_webhooks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_webhook_deliveries_webhook_delivered" ON "webhook_deliveries" USING btree ("webhook_id","delivered_at");--> statement-breakpoint
CREATE INDEX "idx_webhook_deliveries_pending_retry" ON "webhook_deliveries" USING btree ("delivery_status","next_retry_at");