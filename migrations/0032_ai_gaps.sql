-- AI visibility gaps, briefs and Prove (phase 3b). Each week GenReady lists the
-- places that AI answers cite where the brand of a site is absent. The user can
-- ask for an AI-written brief for a place, and Prove checks the result.
--
-- ai_gap_places:  the model check of one place (article, platform, not a gap).
--                 Shared by all sites. The kind own_site is never stored.
-- ai_gap_builds:  one row per built week of a site, also for an empty list.
-- ai_gap_weeks:   the stored list of a week, one row per place.
-- ai_briefs:      the briefs. One open or done brief per site and place.
-- ai_brief_checks: the weekly check of the page of a done brief.
--
-- Safe while the old code runs: only new tables, the old code never reads them.
-- Rollback (after the old code is back):
--   DROP TABLE ai_brief_checks, ai_briefs, ai_gap_weeks, ai_gap_builds, ai_gap_places;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/aiGaps.ts. Constraint and index names match the names
-- drizzle-kit gives, so a later push sees no difference.
-- In production the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS ai_gap_places (
  place_key text PRIMARY KEY NOT NULL,
  kind_model varchar(16),
  model_reason text,
  checked_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_gap_builds (
  domain_id uuid NOT NULL,
  week_start date NOT NULL,
  built_at timestamp with time zone NOT NULL,
  places integer NOT NULL,
  CONSTRAINT ai_gap_builds_domain_id_week_start_pk PRIMARY KEY (domain_id, week_start),
  CONSTRAINT ai_gap_builds_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_gap_weeks (
  domain_id uuid NOT NULL,
  week_start date NOT NULL,
  place_key text NOT NULL,
  kind varchar(16) NOT NULL,
  rank integer NOT NULL,
  answers integer NOT NULL,
  prompt_ids uuid[] NOT NULL,
  example_urls text[] NOT NULL,
  title text,
  CONSTRAINT ai_gap_weeks_domain_id_week_start_place_key_pk
    PRIMARY KEY (domain_id, week_start, place_key),
  CONSTRAINT ai_gap_weeks_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_briefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  domain_id uuid NOT NULL,
  place_key text NOT NULL,
  kind varchar(16) NOT NULL,
  title text,
  prompt_ids uuid[] NOT NULL,
  example_urls text[] NOT NULL,
  content jsonb NOT NULL,
  status varchar(16) DEFAULT 'open' NOT NULL,
  result_url text,
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  done_at timestamp with time zone,
  closed_at timestamp with time zone,
  CONSTRAINT ai_briefs_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_briefs_domain_created
  ON ai_briefs USING btree (domain_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_briefs_domain_place_live
  ON ai_briefs USING btree (domain_id, place_key) WHERE status IN ('open', 'done');

CREATE TABLE IF NOT EXISTS ai_brief_checks (
  brief_id uuid NOT NULL,
  checked_on date NOT NULL,
  named boolean,
  http_status integer,
  impressions integer,
  CONSTRAINT ai_brief_checks_brief_id_checked_on_pk PRIMARY KEY (brief_id, checked_on),
  CONSTRAINT ai_brief_checks_brief_id_ai_briefs_id_fk
    FOREIGN KEY (brief_id) REFERENCES public.ai_briefs(id) ON DELETE CASCADE
);
