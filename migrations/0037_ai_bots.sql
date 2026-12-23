-- AI bot visits (phase 4): a nightly job reads the bot requests of a
-- customer's Cloudflare zones and stores daily totals.
--
-- cloudflare_connections:    one Cloudflare account of a user. The refresh token
--                            is stored encrypted only.
-- cloudflare_zones:          a zone that a connection can read.
-- cloudflare_domain_links:   the one zone a domain reads from, and the sync state.
-- ai_bot_sites:              the AI bot state of a domain. history_lost_at starts
--                            the 90 days after which all rows of the domain go.
-- ai_bot_intentional_blocks: a bot that the owner blocks on purpose.
-- ai_bot_daily:              daily totals per domain, source and bot. Kept 16 months.
-- ai_bot_page_daily:         daily visits per page, bot and status. Kept 90 days.
--
-- No table holds an IP address.
-- Safe while the old code runs: only new tables, the old code never reads
-- them.
-- Rollback (after the old code is back):
--   DROP TABLE ai_bot_page_daily, ai_bot_daily, ai_bot_intentional_blocks,
--     ai_bot_sites, cloudflare_domain_links, cloudflare_zones,
--     cloudflare_connections;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/aiBots.ts. Constraint and index names match the names
-- drizzle-kit gives, so a later push sees no difference. In production the
-- schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS cloudflare_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  cf_user_id text NOT NULL,
  label varchar(320) NOT NULL,
  refresh_token_enc text NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active',
  last_error text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT cloudflare_connections_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cloudflare_connections_user_cf
  ON cloudflare_connections (user_id, cf_user_id);

CREATE TABLE IF NOT EXISTS cloudflare_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL,
  user_id uuid NOT NULL,
  zone_id varchar(64) NOT NULL,
  name varchar(253) NOT NULL,
  plan varchar(64),
  listed boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT cloudflare_zones_connection_id_cloudflare_connections_id_fk
    FOREIGN KEY (connection_id) REFERENCES public.cloudflare_connections(id) ON DELETE CASCADE,
  CONSTRAINT cloudflare_zones_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cloudflare_zones_connection_zone
  ON cloudflare_zones (connection_id, zone_id);
CREATE INDEX IF NOT EXISTS idx_cloudflare_zones_user_id ON cloudflare_zones (user_id);

CREATE TABLE IF NOT EXISTS cloudflare_domain_links (
  domain_id uuid PRIMARY KEY,
  zone_row_id uuid NOT NULL,
  history_loaded_at timestamptz,
  last_synced_day date,
  has_traffic boolean,
  last_error varchar(64),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT cloudflare_domain_links_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE,
  CONSTRAINT cloudflare_domain_links_zone_row_id_cloudflare_zones_id_fk
    FOREIGN KEY (zone_row_id) REFERENCES public.cloudflare_zones(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_cloudflare_domain_links_zone ON cloudflare_domain_links (zone_row_id);

CREATE TABLE IF NOT EXISTS ai_bot_sites (
  domain_id uuid PRIMARY KEY,
  source varchar(16) NOT NULL,
  robots_blocked_bots text[] NOT NULL DEFAULT '{}',
  robots_checked_at timestamptz,
  history_lost_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_bot_sites_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_bot_intentional_blocks (
  domain_id uuid NOT NULL,
  bot varchar(32) NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_bot_intentional_blocks_domain_id_bot_pk PRIMARY KEY (domain_id, bot),
  CONSTRAINT ai_bot_intentional_blocks_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE,
  CONSTRAINT ai_bot_intentional_blocks_created_by_users_id_fk
    FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS ai_bot_daily (
  domain_id uuid NOT NULL,
  source varchar(16) NOT NULL,
  date date NOT NULL,
  bot varchar(32) NOT NULL,
  read integer NOT NULL DEFAULT 0,
  refused_cloudflare integer NOT NULL DEFAULT 0,
  refused_server integer NOT NULL DEFAULT 0,
  refused_status smallint,
  not_found integer NOT NULL DEFAULT 0,
  server_error integer NOT NULL DEFAULT 0,
  unconfirmed integer NOT NULL DEFAULT 0,
  estimated boolean NOT NULL DEFAULT false,
  CONSTRAINT ai_bot_daily_domain_id_source_date_bot_pk PRIMARY KEY (domain_id, source, date, bot),
  CONSTRAINT ai_bot_daily_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_bot_daily_date ON ai_bot_daily (date);

CREATE TABLE IF NOT EXISTS ai_bot_page_daily (
  domain_id uuid NOT NULL,
  source varchar(16) NOT NULL,
  date date NOT NULL,
  bot varchar(32) NOT NULL,
  path_hash varchar(64) NOT NULL,
  status smallint NOT NULL,
  path varchar(2048) NOT NULL,
  outcome varchar(16) NOT NULL,
  visits integer NOT NULL,
  CONSTRAINT ai_bot_page_daily_pk PRIMARY KEY (domain_id, source, date, bot, path_hash, status),
  CONSTRAINT ai_bot_page_daily_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_ai_bot_page_daily_date ON ai_bot_page_daily (date);
