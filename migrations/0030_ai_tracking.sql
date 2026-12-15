-- AI visibility tracking (phase 3a). GenReady asks AI engines the prompts of a
-- site through a vendor (cloro), and stores if each answer names or cites the
-- site. The database is the queue: ai_tracking_runs holds the work and the facts.
--
-- ai_tracking_profiles: the tracking settings of one domain.
-- ai_tracking_prompts:  the prompts. An edit retires the old row and adds a new one.
-- ai_tracking_runs:     one row per prompt, engine and run date. Kept forever.
-- ai_answer_texts:      the answer text. server/cleanup.ts deletes it after 90 days.
-- ai_source_urls:       each cited URL once. The code drops URLs over 2048 characters.
-- ai_answer_sources:    which answer cites which URL. Kept forever.
-- ai_tracking_weekly:   weekly totals for the dashboard. Kept forever.
-- ai_spend_alerts:      one row per billing month and level, so an alert is sent once.
-- ai_snapshots:         the free snapshot, one row per account.
--
-- Safe while the old code runs: only new tables, the old code never reads them.
-- Rollback (after the old code is back):
--   DROP TABLE ai_snapshots, ai_spend_alerts, ai_tracking_weekly,
--              ai_answer_sources, ai_source_urls, ai_answer_texts,
--              ai_tracking_runs, ai_tracking_prompts, ai_tracking_profiles;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/aiTracking.ts. Constraint and index names match the names
-- drizzle-kit gives, so a later push sees no difference.
-- In production the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS ai_tracking_profiles (
  domain_id uuid PRIMARY KEY NOT NULL,
  status varchar(16) DEFAULT 'draft' NOT NULL,
  brand_names text[] DEFAULT '{}' NOT NULL,
  country varchar(2),
  language varchar(8),
  schedule varchar(3) NOT NULL,
  slot_minute integer NOT NULL,
  reviewed_at timestamp with time zone,
  search_console_consent_at timestamp with time zone,
  next_run_date date,
  last_error text,
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  updated_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT ai_tracking_profiles_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_tracking_prompts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  domain_id uuid NOT NULL,
  text varchar(300) NOT NULL,
  search_query varchar(120) NOT NULL,
  "group" varchar(16) NOT NULL,
  branded boolean DEFAULT false NOT NULL,
  source varchar(16) NOT NULL,
  kind varchar(16) DEFAULT 'track' NOT NULL,
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  retired_at timestamp with time zone,
  CONSTRAINT ai_tracking_prompts_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_tracking_prompts_active
  ON ai_tracking_prompts USING btree (domain_id, kind) WHERE retired_at IS NULL;

CREATE TABLE IF NOT EXISTS ai_tracking_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  domain_id uuid NOT NULL,
  prompt_id uuid NOT NULL,
  engine varchar(12) NOT NULL,
  kind varchar(16) DEFAULT 'track' NOT NULL,
  run_date date NOT NULL,
  status varchar(16) DEFAULT 'pending' NOT NULL,
  vendor varchar(16) DEFAULT 'cloro' NOT NULL,
  vendor_task_id text,
  idempotency_key varchar(64),
  lease_until timestamp with time zone,
  attempts integer DEFAULT 0 NOT NULL,
  credits_reserved integer DEFAULT 0 NOT NULL,
  credits_charged integer DEFAULT 0 NOT NULL,
  submitted_at timestamp with time zone,
  completed_at timestamp with time zone,
  error text,
  mentioned boolean,
  cited boolean,
  aio_present boolean,
  empty_answer boolean,
  source_count integer,
  entities text[],
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT ai_tracking_runs_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE,
  CONSTRAINT ai_tracking_runs_prompt_id_ai_tracking_prompts_id_fk
    FOREIGN KEY (prompt_id) REFERENCES public.ai_tracking_prompts(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_tracking_runs_prompt_engine_date_kind
  ON ai_tracking_runs USING btree (prompt_id, engine, run_date, kind);
CREATE INDEX IF NOT EXISTS idx_ai_tracking_runs_status_lease
  ON ai_tracking_runs USING btree (status, lease_until);
CREATE INDEX IF NOT EXISTS idx_ai_tracking_runs_domain_date
  ON ai_tracking_runs USING btree (domain_id, run_date);
CREATE INDEX IF NOT EXISTS idx_ai_tracking_runs_completed_at
  ON ai_tracking_runs USING btree (completed_at);

CREATE TABLE IF NOT EXISTS ai_answer_texts (
  run_id uuid PRIMARY KEY NOT NULL,
  text text NOT NULL,
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT ai_answer_texts_run_id_ai_tracking_runs_id_fk
    FOREIGN KEY (run_id) REFERENCES public.ai_tracking_runs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_answer_texts_created_at
  ON ai_answer_texts USING btree (created_at);

CREATE TABLE IF NOT EXISTS ai_source_urls (
  id bigserial PRIMARY KEY NOT NULL,
  url text NOT NULL,
  host varchar(253) NOT NULL,
  first_label text,
  first_seen_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT ai_source_urls_url_unique UNIQUE (url)
);

CREATE TABLE IF NOT EXISTS ai_answer_sources (
  run_id uuid NOT NULL,
  position integer NOT NULL,
  source_url_id bigint NOT NULL,
  CONSTRAINT ai_answer_sources_run_id_position_pk PRIMARY KEY (run_id, position),
  CONSTRAINT ai_answer_sources_run_id_ai_tracking_runs_id_fk
    FOREIGN KEY (run_id) REFERENCES public.ai_tracking_runs(id) ON DELETE CASCADE,
  CONSTRAINT ai_answer_sources_source_url_id_ai_source_urls_id_fk
    FOREIGN KEY (source_url_id) REFERENCES public.ai_source_urls(id)
);
CREATE INDEX IF NOT EXISTS idx_ai_answer_sources_source_url_id
  ON ai_answer_sources USING btree (source_url_id);

CREATE TABLE IF NOT EXISTS ai_tracking_weekly (
  domain_id uuid NOT NULL,
  week_start date NOT NULL,
  engine varchar(12) NOT NULL,
  branded boolean NOT NULL,
  answers integer DEFAULT 0 NOT NULL,
  mentioned integer DEFAULT 0 NOT NULL,
  cited integer DEFAULT 0 NOT NULL,
  aio_queries integer DEFAULT 0 NOT NULL,
  aio_present integer DEFAULT 0 NOT NULL,
  run_days integer DEFAULT 0 NOT NULL,
  low_pct real,
  high_pct real,
  updated_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT ai_tracking_weekly_domain_id_week_start_engine_branded_pk
    PRIMARY KEY (domain_id, week_start, engine, branded),
  CONSTRAINT ai_tracking_weekly_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_spend_alerts (
  billing_month date NOT NULL,
  level smallint NOT NULL,
  sent_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT ai_spend_alerts_billing_month_level_pk PRIMARY KEY (billing_month, level)
);

CREATE TABLE IF NOT EXISTS ai_snapshots (
  user_id uuid PRIMARY KEY NOT NULL,
  domain_id uuid NOT NULL,
  hostname varchar(253) NOT NULL,
  status varchar(12) DEFAULT 'queued' NOT NULL,
  reused_from_user_id uuid,
  requested_at timestamp with time zone DEFAULT NOW() NOT NULL,
  completed_at timestamp with time zone,
  CONSTRAINT ai_snapshots_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE,
  CONSTRAINT ai_snapshots_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_snapshots_hostname_completed_at
  ON ai_snapshots USING btree (hostname, completed_at);
