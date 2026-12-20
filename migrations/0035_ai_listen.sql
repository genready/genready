-- Listen: Reddit and X ideas for the AI visibility list (phase 3d). Each week
-- GenReady reads the Reddit and X posts about the topics of a site and turns
-- them into reply cards (listen_thread) and page cards (listen_topic).
--
-- ai_listen_jobs:  one row per site and week. The Bright Data snapshots, the
--                  model selection and the counts of the week.
-- ai_listen_posts: the posts that the cards read. Text is kept 90 days.
-- ai_gap_weeks.note: a short line on a card (for example why it is listed).
--
-- Safe while the old code runs: only new tables and a nullable column, the
-- old code never reads them.
-- Rollback (after the old code is back):
--   DROP TABLE ai_listen_posts, ai_listen_jobs;
--   ALTER TABLE ai_gap_weeks DROP COLUMN note;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/aiListen.ts and shared/schemas/aiGaps.ts. Constraint and
-- index names match the names drizzle-kit gives, so a later push sees no
-- difference. In production the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS ai_listen_jobs (
  domain_id uuid NOT NULL,
  week_start date NOT NULL,
  topics text[] NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'waiting',
  snapshots jsonb NOT NULL DEFAULT '[]'::jsonb,
  selection jsonb,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  error varchar(64),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  done_at timestamptz,
  CONSTRAINT ai_listen_jobs_domain_id_week_start_pk PRIMARY KEY (domain_id, week_start),
  CONSTRAINT ai_listen_jobs_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_listen_jobs_status ON ai_listen_jobs (status, lease_until);

CREATE TABLE IF NOT EXISTS ai_listen_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id uuid NOT NULL,
  week_start date NOT NULL,
  source varchar(8) NOT NULL,
  url text NOT NULL,
  cited_answers integer NOT NULL DEFAULT 0,
  community varchar(64),
  title text,
  excerpt text,
  score integer,
  comments integer,
  posted_at timestamptz,
  topic text,
  top_comments jsonb,
  CONSTRAINT uq_ai_listen_posts_domain_week_url UNIQUE (domain_id, week_start, url),
  CONSTRAINT ai_listen_posts_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);

ALTER TABLE ai_gap_weeks ADD COLUMN IF NOT EXISTS note text;
