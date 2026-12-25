CREATE TABLE "account_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"email" varchar(255) NOT NULL,
	"role" varchar(16) NOT NULL,
	"client_id" uuid,
	"token_hash" varchar(64) NOT NULL,
	"invited_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "account_invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "account_invites_role_check" CHECK ("account_invites"."role" IN ('member', 'client')),
	CONSTRAINT "account_invites_client_check" CHECK (("account_invites"."role" = 'client') = ("account_invites"."client_id" IS NOT NULL)),
	CONSTRAINT "account_invites_email_lower_check" CHECK ("account_invites"."email" = lower("account_invites"."email"))
);
--> statement-breakpoint
CREATE TABLE "account_members" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"role" varchar(16) NOT NULL,
	"client_id" uuid,
	"suspended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "account_members_role_check" CHECK ("account_members"."role" IN ('member', 'client')),
	CONSTRAINT "account_members_client_check" CHECK (("account_members"."role" = 'client') = ("account_members"."client_id" IS NOT NULL)),
	CONSTRAINT "account_members_not_self_check" CHECK ("account_members"."user_id" <> "account_members"."owner_id")
);
--> statement-breakpoint
CREATE TABLE "client_sites" (
	"domain_id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_bot_daily" (
	"domain_id" uuid NOT NULL,
	"source" varchar(16) NOT NULL,
	"date" date NOT NULL,
	"bot" varchar(32) NOT NULL,
	"read" integer DEFAULT 0 NOT NULL,
	"refused_cloudflare" integer DEFAULT 0 NOT NULL,
	"refused_server" integer DEFAULT 0 NOT NULL,
	"refused_status" smallint,
	"not_found" integer DEFAULT 0 NOT NULL,
	"server_error" integer DEFAULT 0 NOT NULL,
	"unconfirmed" integer DEFAULT 0 NOT NULL,
	"estimated" boolean DEFAULT false NOT NULL,
	CONSTRAINT "ai_bot_daily_domain_id_source_date_bot_pk" PRIMARY KEY("domain_id","source","date","bot")
);
--> statement-breakpoint
CREATE TABLE "ai_bot_intentional_blocks" (
	"domain_id" uuid NOT NULL,
	"bot" varchar(32) NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "ai_bot_intentional_blocks_domain_id_bot_pk" PRIMARY KEY("domain_id","bot")
);
--> statement-breakpoint
CREATE TABLE "ai_bot_page_daily" (
	"domain_id" uuid NOT NULL,
	"source" varchar(16) NOT NULL,
	"date" date NOT NULL,
	"bot" varchar(32) NOT NULL,
	"path_hash" varchar(64) NOT NULL,
	"status" smallint NOT NULL,
	"path" varchar(2048) NOT NULL,
	"outcome" varchar(16) NOT NULL,
	"visits" integer NOT NULL,
	CONSTRAINT "ai_bot_page_daily_pk" PRIMARY KEY("domain_id","source","date","bot","path_hash","status")
);
--> statement-breakpoint
CREATE TABLE "ai_bot_sites" (
	"domain_id" uuid PRIMARY KEY NOT NULL,
	"source" varchar(16) NOT NULL,
	"robots_blocked_bots" text[] DEFAULT '{}' NOT NULL,
	"robots_checked_at" timestamp with time zone,
	"history_lost_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cloudflare_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"cf_user_id" text NOT NULL,
	"label" varchar(320) NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cloudflare_domain_links" (
	"domain_id" uuid PRIMARY KEY NOT NULL,
	"zone_row_id" uuid NOT NULL,
	"history_loaded_at" timestamp with time zone,
	"last_synced_day" date,
	"has_traffic" boolean,
	"last_error" varchar(64),
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cloudflare_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"zone_id" varchar(64) NOT NULL,
	"name" varchar(253) NOT NULL,
	"plan" varchar(64),
	"listed" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_brief_checks" (
	"brief_id" uuid NOT NULL,
	"checked_on" date NOT NULL,
	"named" boolean,
	"http_status" integer,
	"impressions" integer,
	CONSTRAINT "ai_brief_checks_brief_id_checked_on_pk" PRIMARY KEY("brief_id","checked_on")
);
--> statement-breakpoint
CREATE TABLE "ai_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"place_key" text NOT NULL,
	"kind" varchar(16) NOT NULL,
	"title" text,
	"prompt_ids" uuid[] NOT NULL,
	"example_urls" text[] NOT NULL,
	"content" jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"result_url" text,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"done_at" timestamp with time zone,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_gap_builds" (
	"domain_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"built_at" timestamp with time zone NOT NULL,
	"places" integer NOT NULL,
	CONSTRAINT "ai_gap_builds_domain_id_week_start_pk" PRIMARY KEY("domain_id","week_start")
);
--> statement-breakpoint
CREATE TABLE "ai_gap_places" (
	"place_key" text PRIMARY KEY NOT NULL,
	"kind_model" varchar(16),
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_gap_weeks" (
	"domain_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"place_key" text NOT NULL,
	"kind" varchar(16) NOT NULL,
	"rank" integer NOT NULL,
	"answers" integer NOT NULL,
	"prompt_ids" uuid[] NOT NULL,
	"example_urls" text[] NOT NULL,
	"title" text,
	"note" text,
	CONSTRAINT "ai_gap_weeks_domain_id_week_start_place_key_pk" PRIMARY KEY("domain_id","week_start","place_key")
);
--> statement-breakpoint
CREATE TABLE "ai_listen_jobs" (
	"domain_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"topics" text[] NOT NULL,
	"status" varchar(16) DEFAULT 'waiting' NOT NULL,
	"snapshots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"selection" jsonb,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lease_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" varchar(64),
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"done_at" timestamp with time zone,
	CONSTRAINT "ai_listen_jobs_domain_id_week_start_pk" PRIMARY KEY("domain_id","week_start")
);
--> statement-breakpoint
CREATE TABLE "ai_listen_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"source" varchar(8) NOT NULL,
	"url" text NOT NULL,
	"cited_answers" integer DEFAULT 0 NOT NULL,
	"community" varchar(64),
	"title" text,
	"excerpt" text,
	"score" integer,
	"comments" integer,
	"posted_at" timestamp with time zone,
	"topic" text,
	"top_comments" jsonb,
	CONSTRAINT "uq_ai_listen_posts_domain_week_url" UNIQUE("domain_id","week_start","url")
);
--> statement-breakpoint
CREATE TABLE "ai_answer_sources" (
	"run_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"source_url_id" bigint NOT NULL,
	CONSTRAINT "ai_answer_sources_run_id_position_pk" PRIMARY KEY("run_id","position")
);
--> statement-breakpoint
CREATE TABLE "ai_answer_texts" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_snapshots" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"domain_id" uuid NOT NULL,
	"hostname" varchar(253) NOT NULL,
	"status" varchar(12) DEFAULT 'queued' NOT NULL,
	"reused_from_user_id" uuid,
	"requested_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_source_urls" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"host" varchar(253) NOT NULL,
	"first_label" text,
	"first_seen_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "ai_source_urls_url_unique" UNIQUE("url")
);
--> statement-breakpoint
CREATE TABLE "ai_spend_alerts" (
	"billing_month" date NOT NULL,
	"level" smallint NOT NULL,
	"sent_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "ai_spend_alerts_billing_month_level_pk" PRIMARY KEY("billing_month","level")
);
--> statement-breakpoint
CREATE TABLE "ai_spend_daily" (
	"day" date NOT NULL,
	"kind" varchar(16) NOT NULL,
	"credits" integer DEFAULT 0 NOT NULL,
	"snapshots_started" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_spend_daily_day_kind_pk" PRIMARY KEY("day","kind")
);
--> statement-breakpoint
CREATE TABLE "ai_tracking_profiles" (
	"domain_id" uuid PRIMARY KEY NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"brand_names" text[] DEFAULT '{}' NOT NULL,
	"country" varchar(2),
	"language" varchar(8),
	"schedule" varchar(3) NOT NULL,
	"slot_minute" integer NOT NULL,
	"reviewed_at" timestamp with time zone,
	"search_console_consent_at" timestamp with time zone,
	"next_run_date" date,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_tracking_prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"text" varchar(300) NOT NULL,
	"search_query" varchar(120) NOT NULL,
	"group" varchar(16) NOT NULL,
	"branded" boolean DEFAULT false NOT NULL,
	"source" varchar(16) NOT NULL,
	"kind" varchar(16) DEFAULT 'track' NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"retired_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_tracking_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"engine" varchar(12) NOT NULL,
	"kind" varchar(16) DEFAULT 'track' NOT NULL,
	"run_date" date NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"vendor" varchar(16) DEFAULT 'cloro' NOT NULL,
	"vendor_task_id" text,
	"idempotency_key" varchar(64),
	"lease_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"credits_reserved" integer DEFAULT 0 NOT NULL,
	"credits_charged" integer DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"error" text,
	"mentioned" boolean,
	"cited" boolean,
	"aio_present" boolean,
	"empty_answer" boolean,
	"source_count" integer,
	"entities" text[],
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_tracking_weekly" (
	"domain_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"engine" varchar(12) NOT NULL,
	"branded" boolean NOT NULL,
	"answers" integer DEFAULT 0 NOT NULL,
	"mentioned" integer DEFAULT 0 NOT NULL,
	"cited" integer DEFAULT 0 NOT NULL,
	"aio_queries" integer DEFAULT 0 NOT NULL,
	"aio_present" integer DEFAULT 0 NOT NULL,
	"run_days" integer DEFAULT 0 NOT NULL,
	"low_pct" real,
	"high_pct" real,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "ai_tracking_weekly_domain_id_week_start_engine_branded_pk" PRIMARY KEY("domain_id","week_start","engine","branded")
);
--> statement-breakpoint
CREATE TABLE "app_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"session_id" varchar(64),
	"event_type" varchar(50) NOT NULL,
	"event_data" jsonb,
	"ip_address" varchar(45),
	"user_agent" varchar(500),
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"key_hash" varchar(64) NOT NULL,
	"key_prefix" varchar(12) NOT NULL,
	"name" varchar(100) NOT NULL,
	"scopes" text[] DEFAULT '{analyze,report:read,report:list,usage:read}' NOT NULL,
	"last_used_at" timestamp with time zone,
	"last_ip" varchar(45),
	"domain_id" uuid,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "api_rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"reset_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_usage_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"api_key_id" uuid,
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
	"subcategory_id" uuid,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"author_id" uuid,
	"featured_image" text,
	"meta_title" varchar(200),
	"meta_description" varchar(500),
	"metric_key" varchar(80),
	"help_category" varchar(40),
	"help_order" integer DEFAULT 0 NOT NULL,
	"view_count" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "articles_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "blog_subcategories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(60) NOT NULL,
	"slug" varchar(80) NOT NULL,
	"color" varchar(40) DEFAULT 'slate' NOT NULL,
	"description" varchar(200),
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "blog_subcategories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "anonymous_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fingerprint_hash" text NOT NULL,
	"scan_count" integer DEFAULT 0 NOT NULL,
	"last_scan_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "anonymous_scans_fingerprint_hash_unique" UNIQUE("fingerprint_hash")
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
CREATE TABLE "scan_credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"source" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"expires_at" timestamp with time zone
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
	"plan" varchar(20) DEFAULT 'free' NOT NULL,
	"brand_name" varchar(120),
	"brand_logo" text,
	"brand_color" varchar(9),
	"monthly_scan_limit" integer DEFAULT 10,
	"trial_api_credits" integer DEFAULT 10 NOT NULL,
	"last_share_reward_at" timestamp with time zone,
	"created_via" varchar(32),
	"claimed_at" timestamp with time zone,
	"marketing_consent_at" timestamp with time zone,
	"marketing_consent_text" varchar(200),
	"regression_emails" boolean DEFAULT true NOT NULL,
	"site_pick" uuid[],
	"trial_ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_google_id_unique" UNIQUE("google_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "domains" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"hostname" varchar(253) NOT NULL,
	"display_name" text,
	"client_name" varchar(120),
	"verification_status" varchar(16) DEFAULT 'unverified' NOT NULL,
	"verification_method" varchar(16),
	"verification_token" varchar(64) NOT NULL,
	"verified_at" timestamp with time zone,
	"last_verification_check" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"archived_at" timestamp with time zone,
	"connected_via" varchar(32),
	"plugin_version" varchar(32),
	"last_seen_at" timestamp with time zone,
	"paused_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "site_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" varchar(24) DEFAULT 'discovering' NOT NULL,
	"error_message" text,
	"api_key_id" uuid,
	"kind" varchar(16) DEFAULT 'full' NOT NULL,
	"rescan_of" jsonb,
	"auto_curation" jsonb,
	"discovered_urls" jsonb,
	"selected_urls" jsonb,
	"sampled_urls" jsonb,
	"page_type_distribution" jsonb,
	"sections" jsonb,
	"aggregate_scores" jsonb,
	"site_checks" jsonb,
	"total_pages" integer DEFAULT 0 NOT NULL,
	"completed_pages" integer DEFAULT 0 NOT NULL,
	"failed_pages" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_analysis_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_analysis_id" uuid NOT NULL,
	"analysis_report_id" uuid,
	"url" text NOT NULL,
	"page_type" varchar(24) NOT NULL,
	"weight" numeric(4, 2) DEFAULT '1.0' NOT NULL,
	"section_id" text,
	"status" varchar(16) DEFAULT 'pending' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"owner_key" varchar(300) NOT NULL,
	"fingerprint" varchar(80) NOT NULL,
	"target_key" varchar(80) NOT NULL,
	"rule_id" varchar(80) NOT NULL,
	"metric" varchar(120) NOT NULL,
	"category" varchar(24) NOT NULL,
	"severity" varchar(16) NOT NULL,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"reason" text,
	"ignored_until" timestamp with time zone,
	"scope_level" varchar(16) DEFAULT 'page' NOT NULL,
	"primary_url" text,
	"first_seen_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"last_verified_at" timestamp with time zone,
	"verified_rule_version" integer,
	"regressed_at" timestamp with time zone,
	"last_seen_report_id" uuid,
	"updated_by_api_key_id" uuid,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_authorization_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"client_name" varchar(120),
	"redirect_uri" text NOT NULL,
	"code_challenge" varchar(128) NOT NULL,
	"resource" text,
	"scopes" jsonb NOT NULL,
	"domain_id" uuid,
	"used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "oauth_authorization_codes_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "oauth_revoked_grants" (
	"grant_id" uuid PRIMARY KEY NOT NULL,
	"revoked_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"kind" varchar(16) NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"client_name" varchar(120),
	"scopes" jsonb NOT NULL,
	"domain_id" uuid,
	"audience" text,
	"grant_id" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "oauth_tokens_token_hash_unique" UNIQUE("token_hash")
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
	"visible_text_lines" jsonb,
	"content_hash" varchar(64),
	"current_stage" text,
	"domain_id" uuid,
	"from_cache" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deleted_scan_tombstones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wp_anonymous_scans" (
	"report_id" uuid PRIMARY KEY NOT NULL,
	"host" varchar(253) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheduled_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"url" text NOT NULL,
	"cadence" varchar(8) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"email_notify" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_report_id" uuid,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_console_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"google_sub" varchar(255) NOT NULL,
	"google_email" varchar(320) NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_console_daily" (
	"domain_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"date" date NOT NULL,
	"scope" varchar(16) NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "search_console_daily_domain_id_date_scope_pk" PRIMARY KEY("domain_id","date","scope")
);
--> statement-breakpoint
CREATE TABLE "search_console_domain_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"domain_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"filtered" boolean DEFAULT false NOT NULL,
	"history_loaded_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"history_lost_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT NOW() NOT NULL,
	CONSTRAINT "search_console_domain_links_domain_id_unique" UNIQUE("domain_id")
);
--> statement-breakpoint
CREATE TABLE "search_console_properties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"site_url" varchar(2048) NOT NULL,
	"permission_level" varchar(32) NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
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
ALTER TABLE "account_invites" ADD CONSTRAINT "account_invites_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_invites" ADD CONSTRAINT "account_invites_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_invites" ADD CONSTRAINT "account_invites_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_sites" ADD CONSTRAINT "client_sites_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_sites" ADD CONSTRAINT "client_sites_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_bot_daily" ADD CONSTRAINT "ai_bot_daily_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_bot_intentional_blocks" ADD CONSTRAINT "ai_bot_intentional_blocks_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_bot_intentional_blocks" ADD CONSTRAINT "ai_bot_intentional_blocks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_bot_page_daily" ADD CONSTRAINT "ai_bot_page_daily_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_bot_sites" ADD CONSTRAINT "ai_bot_sites_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloudflare_connections" ADD CONSTRAINT "cloudflare_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloudflare_domain_links" ADD CONSTRAINT "cloudflare_domain_links_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloudflare_domain_links" ADD CONSTRAINT "cloudflare_domain_links_zone_row_id_cloudflare_zones_id_fk" FOREIGN KEY ("zone_row_id") REFERENCES "public"."cloudflare_zones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloudflare_zones" ADD CONSTRAINT "cloudflare_zones_connection_id_cloudflare_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."cloudflare_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cloudflare_zones" ADD CONSTRAINT "cloudflare_zones_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_brief_checks" ADD CONSTRAINT "ai_brief_checks_brief_id_ai_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."ai_briefs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_briefs" ADD CONSTRAINT "ai_briefs_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_gap_builds" ADD CONSTRAINT "ai_gap_builds_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_gap_weeks" ADD CONSTRAINT "ai_gap_weeks_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_listen_jobs" ADD CONSTRAINT "ai_listen_jobs_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_listen_posts" ADD CONSTRAINT "ai_listen_posts_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_answer_sources" ADD CONSTRAINT "ai_answer_sources_run_id_ai_tracking_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."ai_tracking_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_answer_sources" ADD CONSTRAINT "ai_answer_sources_source_url_id_ai_source_urls_id_fk" FOREIGN KEY ("source_url_id") REFERENCES "public"."ai_source_urls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_answer_texts" ADD CONSTRAINT "ai_answer_texts_run_id_ai_tracking_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."ai_tracking_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_snapshots" ADD CONSTRAINT "ai_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_snapshots" ADD CONSTRAINT "ai_snapshots_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tracking_profiles" ADD CONSTRAINT "ai_tracking_profiles_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tracking_prompts" ADD CONSTRAINT "ai_tracking_prompts_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tracking_runs" ADD CONSTRAINT "ai_tracking_runs_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tracking_runs" ADD CONSTRAINT "ai_tracking_runs_prompt_id_ai_tracking_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."ai_tracking_prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tracking_weekly" ADD CONSTRAINT "ai_tracking_weekly_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_events" ADD CONSTRAINT "app_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_usage_log" ADD CONSTRAINT "api_usage_log_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_usage_log" ADD CONSTRAINT "api_usage_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_subcategory_id_blog_subcategories_id_fk" FOREIGN KEY ("subcategory_id") REFERENCES "public"."blog_subcategories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_credits" ADD CONSTRAINT "scan_credits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_analyses" ADD CONSTRAINT "site_analyses_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_analyses" ADD CONSTRAINT "site_analyses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_analyses" ADD CONSTRAINT "site_analyses_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_analysis_pages" ADD CONSTRAINT "site_analysis_pages_site_analysis_id_site_analyses_id_fk" FOREIGN KEY ("site_analysis_id") REFERENCES "public"."site_analyses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_updated_by_api_key_id_api_keys_id_fk" FOREIGN KEY ("updated_by_api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_tokens" ADD CONSTRAINT "oauth_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_tokens" ADD CONSTRAINT "oauth_tokens_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_reports" ADD CONSTRAINT "analysis_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deleted_scan_tombstones" ADD CONSTRAINT "deleted_scan_tombstones_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_anonymous_scans" ADD CONSTRAINT "wp_anonymous_scans_report_id_analysis_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."analysis_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_scans" ADD CONSTRAINT "scheduled_scans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_scans" ADD CONSTRAINT "scheduled_scans_last_report_id_analysis_reports_id_fk" FOREIGN KEY ("last_report_id") REFERENCES "public"."analysis_reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_console_connections" ADD CONSTRAINT "search_console_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_console_daily" ADD CONSTRAINT "search_console_daily_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_console_daily" ADD CONSTRAINT "search_console_daily_property_id_search_console_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."search_console_properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_console_domain_links" ADD CONSTRAINT "search_console_domain_links_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_console_domain_links" ADD CONSTRAINT "search_console_domain_links_property_id_search_console_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."search_console_properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_console_properties" ADD CONSTRAINT "search_console_properties_connection_id_search_console_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."search_console_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_console_properties" ADD CONSTRAINT "search_console_properties_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_logs" ADD CONSTRAINT "security_logs_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_webhooks" ADD CONSTRAINT "api_webhooks_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_webhooks" ADD CONSTRAINT "api_webhooks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhook_id_api_webhooks_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."api_webhooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_report_id_analysis_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."analysis_reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_account_invites_open" ON "account_invites" USING btree ("owner_id","email") WHERE "account_invites"."accepted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "idx_account_invites_client_id" ON "account_invites" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "idx_account_members_owner_id" ON "account_members" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "idx_account_members_client_id" ON "account_members" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "idx_client_sites_client_id" ON "client_sites" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_clients_owner_name" ON "clients" USING btree ("owner_id",lower("name"));--> statement-breakpoint
CREATE INDEX "idx_ai_bot_daily_date" ON "ai_bot_daily" USING btree ("date");--> statement-breakpoint
CREATE INDEX "idx_ai_bot_page_daily_date" ON "ai_bot_page_daily" USING btree ("date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cloudflare_connections_user_cf" ON "cloudflare_connections" USING btree ("user_id","cf_user_id");--> statement-breakpoint
CREATE INDEX "idx_cloudflare_domain_links_zone" ON "cloudflare_domain_links" USING btree ("zone_row_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cloudflare_zones_connection_zone" ON "cloudflare_zones" USING btree ("connection_id","zone_id");--> statement-breakpoint
CREATE INDEX "idx_cloudflare_zones_user_id" ON "cloudflare_zones" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_ai_briefs_domain_created" ON "ai_briefs" USING btree ("domain_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ai_briefs_domain_place_live" ON "ai_briefs" USING btree ("domain_id","place_key") WHERE "ai_briefs"."status" IN ('open', 'done');--> statement-breakpoint
CREATE INDEX "idx_ai_listen_jobs_status" ON "ai_listen_jobs" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "idx_ai_answer_sources_source_url_id" ON "ai_answer_sources" USING btree ("source_url_id");--> statement-breakpoint
CREATE INDEX "idx_ai_answer_texts_created_at" ON "ai_answer_texts" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_ai_snapshots_hostname_completed_at" ON "ai_snapshots" USING btree ("hostname","completed_at");--> statement-breakpoint
CREATE INDEX "idx_ai_tracking_prompts_active" ON "ai_tracking_prompts" USING btree ("domain_id","kind") WHERE "ai_tracking_prompts"."retired_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ai_tracking_runs_prompt_engine_date_kind" ON "ai_tracking_runs" USING btree ("prompt_id","engine","run_date","kind");--> statement-breakpoint
CREATE INDEX "idx_ai_tracking_runs_status_lease" ON "ai_tracking_runs" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "idx_ai_tracking_runs_domain_date" ON "ai_tracking_runs" USING btree ("domain_id","run_date");--> statement-breakpoint
CREATE INDEX "idx_ai_tracking_runs_completed_at" ON "ai_tracking_runs" USING btree ("completed_at");--> statement-breakpoint
CREATE INDEX "idx_app_events_user_id" ON "app_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_app_events_session_id" ON "app_events" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "idx_app_events_event_type" ON "app_events" USING btree ("event_type");--> statement-breakpoint
CREATE INDEX "idx_app_events_created_at" ON "app_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_app_events_type_created" ON "app_events" USING btree ("event_type","created_at");--> statement-breakpoint
CREATE INDEX "idx_api_keys_user_id" ON "api_keys" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_api_keys_key_hash" ON "api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "idx_api_keys_key_prefix" ON "api_keys" USING btree ("key_prefix");--> statement-breakpoint
CREATE INDEX "idx_api_usage_log_api_key_created" ON "api_usage_log" USING btree ("api_key_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_api_usage_log_user_created" ON "api_usage_log" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_articles_category_status" ON "articles" USING btree ("category","status");--> statement-breakpoint
CREATE INDEX "idx_articles_published_at" ON "articles" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "idx_articles_author_id" ON "articles" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "idx_articles_metric_key" ON "articles" USING btree ("metric_key");--> statement-breakpoint
CREATE INDEX "idx_articles_subcategory_id" ON "articles" USING btree ("subcategory_id");--> statement-breakpoint
CREATE INDEX "idx_blog_subcategories_sort" ON "blog_subcategories" USING btree ("sort_order");--> statement-breakpoint
CREATE INDEX "idx_password_reset_tokens_expires_at" ON "password_reset_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_password_reset_tokens_user_id" ON "password_reset_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_scan_credits_user_id" ON "scan_credits" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_scan_credits_expires" ON "scan_credits" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_users_unclaimed_wordpress" ON "users" USING btree ("created_at") WHERE created_via = 'wordpress' AND claimed_at IS NULL;--> statement-breakpoint
CREATE INDEX "idx_domains_user_id" ON "domains" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_domains_hostname" ON "domains" USING btree ("hostname");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_domains_verified_hostname" ON "domains" USING btree ("hostname") WHERE verification_status = 'verified' AND archived_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_domains_user_hostname" ON "domains" USING btree ("user_id","hostname") WHERE archived_at IS NULL;--> statement-breakpoint
CREATE INDEX "idx_site_analyses_domain_id" ON "site_analyses" USING btree ("domain_id");--> statement-breakpoint
CREATE INDEX "idx_site_analyses_user_id" ON "site_analyses" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_site_analyses_created_at" ON "site_analyses" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_site_analysis_pages_site_id" ON "site_analysis_pages" USING btree ("site_analysis_id");--> statement-breakpoint
CREATE INDEX "idx_site_analysis_pages_report_id" ON "site_analysis_pages" USING btree ("analysis_report_id");--> statement-breakpoint
CREATE INDEX "idx_site_analysis_pages_section_id" ON "site_analysis_pages" USING btree ("site_analysis_id","section_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_findings_owner_fingerprint" ON "findings" USING btree ("user_id","owner_key","fingerprint");--> statement-breakpoint
CREATE INDEX "idx_findings_owner_target" ON "findings" USING btree ("user_id","owner_key","target_key");--> statement-breakpoint
CREATE INDEX "idx_oauth_codes_expires_at" ON "oauth_authorization_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_oauth_tokens_user" ON "oauth_tokens" USING btree ("user_id","revoked_at");--> statement-breakpoint
CREATE INDEX "idx_oauth_tokens_grant" ON "oauth_tokens" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "idx_oauth_tokens_expires_at" ON "oauth_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_user_id" ON "analysis_reports" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_session_id" ON "analysis_reports" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_created_at" ON "analysis_reports" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_user_id_created_at" ON "analysis_reports" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_session_id_user_id" ON "analysis_reports" USING btree ("session_id","user_id");--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_domain_id" ON "analysis_reports" USING btree ("domain_id");--> statement-breakpoint
CREATE INDEX "idx_deleted_scan_tombstones_user_scanned" ON "deleted_scan_tombstones" USING btree ("user_id","scanned_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_wp_anonymous_scans_token_hash" ON "wp_anonymous_scans" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_wp_anonymous_scans_created_at" ON "wp_anonymous_scans" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_scheduled_scans_user_id" ON "scheduled_scans" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_scheduled_scans_next_run" ON "scheduled_scans" USING btree ("next_run_at","enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_search_console_connections_user_sub" ON "search_console_connections" USING btree ("user_id","google_sub");--> statement-breakpoint
CREATE INDEX "idx_search_console_daily_property_id" ON "search_console_daily" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "idx_search_console_domain_links_property_id" ON "search_console_domain_links" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_search_console_properties_connection_site" ON "search_console_properties" USING btree ("connection_id","site_url");--> statement-breakpoint
CREATE INDEX "idx_search_console_properties_user_id" ON "search_console_properties" USING btree ("user_id");--> statement-breakpoint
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