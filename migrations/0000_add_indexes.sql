CREATE TABLE "ai_prompts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"prompt" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW(),
	"updated_at" timestamp with time zone DEFAULT NOW(),
	CONSTRAINT "ai_prompts_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "analysis_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar,
	"session_id" varchar(64),
	"url" text NOT NULL,
	"status" varchar(20) DEFAULT 'processing' NOT NULL,
	"error_message" text,
	"deterministic_data" jsonb,
	"llm_data" jsonb,
	"final_scores" jsonb,
	"extracted_text" text,
	"markdown_content" text,
	"screenshot_data" text,
	"screenshot_url" text,
	"ai_prompt_results" jsonb,
	"ai_prompt_positions" jsonb,
	"cleaned_html" text,
	"readability_markdown" text,
	"content_author" text,
	"content_published_date" text,
	"content_last_updated_date" text,
	"created_at" timestamp with time zone DEFAULT NOW(),
	"updated_at" timestamp with time zone DEFAULT NOW()
);
--> statement-breakpoint
CREATE TABLE "app_settings" (
	"id" varchar PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"description" text,
	"updated_at" timestamp with time zone DEFAULT NOW()
);
--> statement-breakpoint
CREATE TABLE "articles" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"content" text NOT NULL,
	"excerpt" text,
	"category" varchar(20) NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"author_id" varchar,
	"featured_image" text,
	"meta_title" text,
	"meta_description" text,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW(),
	"updated_at" timestamp with time zone DEFAULT NOW(),
	CONSTRAINT "articles_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "attack_patterns" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"category" varchar(50) NOT NULL,
	"pattern" text NOT NULL,
	"description" text,
	"severity" varchar(20) DEFAULT 'medium' NOT NULL,
	"threat_score" integer DEFAULT 50 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"detection_count" integer DEFAULT 0 NOT NULL,
	"last_detected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW(),
	"updated_at" timestamp with time zone DEFAULT NOW(),
	CONSTRAINT "attack_patterns_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "ip_blocks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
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
	"created_at" timestamp with time zone DEFAULT NOW(),
	"updated_at" timestamp with time zone DEFAULT NOW(),
	CONSTRAINT "ip_blocks_ip_address_unique" UNIQUE("ip_address")
);
--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW(),
	CONSTRAINT "password_reset_tokens_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "security_alerts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"alert_type" varchar(50) NOT NULL,
	"condition" jsonb NOT NULL,
	"severity" varchar(20) DEFAULT 'medium' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"notification_channels" jsonb DEFAULT '[]'::jsonb,
	"cooldown_minutes" integer DEFAULT 60,
	"last_triggered_at" timestamp with time zone,
	"trigger_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW(),
	"updated_at" timestamp with time zone DEFAULT NOW()
);
--> statement-breakpoint
CREATE TABLE "security_logs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_type" varchar(50) NOT NULL,
	"severity" varchar(20) NOT NULL,
	"ip_address" varchar(45),
	"user_id" varchar,
	"user_agent" text,
	"request_method" varchar(10),
	"request_path" text,
	"request_body" jsonb,
	"request_headers" jsonb,
	"response_status" varchar(10),
	"error_message" text,
	"metadata" jsonb,
	"attack_pattern" text,
	"threat_score" integer,
	"is_resolved" boolean DEFAULT false NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" varchar,
	"created_at" timestamp with time zone DEFAULT NOW()
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" varchar PRIMARY KEY NOT NULL,
	"user_id" varchar NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW(),
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text,
	"password" text,
	"google_id" text,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"avatar" text,
	"role" varchar(20) DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW(),
	"updated_at" timestamp with time zone DEFAULT NOW(),
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_google_id_unique" UNIQUE("google_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "analysis_reports" ADD CONSTRAINT "analysis_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_user_id" ON "analysis_reports" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_session_id" ON "analysis_reports" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_created_at" ON "analysis_reports" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_user_id_created_at" ON "analysis_reports" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_session_id_user_id" ON "analysis_reports" USING btree ("session_id","user_id");--> statement-breakpoint
CREATE INDEX "idx_articles_category_status" ON "articles" USING btree ("category","status");--> statement-breakpoint
CREATE INDEX "idx_articles_published_at" ON "articles" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "idx_articles_author_id" ON "articles" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "idx_attack_patterns_is_active" ON "attack_patterns" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "idx_attack_patterns_category" ON "attack_patterns" USING btree ("category");--> statement-breakpoint
CREATE INDEX "idx_ip_blocks_is_blocked" ON "ip_blocks" USING btree ("is_blocked");--> statement-breakpoint
CREATE INDEX "idx_ip_blocks_last_violation_at" ON "ip_blocks" USING btree ("last_violation_at");--> statement-breakpoint
CREATE INDEX "idx_password_reset_tokens_expires_at" ON "password_reset_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_password_reset_tokens_user_id" ON "password_reset_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_security_logs_event_type" ON "security_logs" USING btree ("event_type");--> statement-breakpoint
CREATE INDEX "idx_security_logs_severity" ON "security_logs" USING btree ("severity");--> statement-breakpoint
CREATE INDEX "idx_security_logs_ip_address" ON "security_logs" USING btree ("ip_address");--> statement-breakpoint
CREATE INDEX "idx_security_logs_created_at" ON "security_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_security_logs_user_id" ON "security_logs" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_security_logs_is_resolved" ON "security_logs" USING btree ("is_resolved");--> statement-breakpoint
CREATE INDEX "idx_security_logs_severity_created_at" ON "security_logs" USING btree ("severity","created_at");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");