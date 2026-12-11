-- Google Search Console (phase 2a). A user connects a Google account, GenReady
-- lists the account's Search Console properties, links each domain to the best
-- property, and on paid plans stores the daily clicks and impressions. That
-- history is deleted 90 days after the owner loses the paid feature
-- (server/cleanup.ts), or at once on disconnect or account deletion.
--
-- search_console_connections: one row per (user, Google account). The refresh
--   token is encrypted with SEARCH_CONSOLE_TOKEN_KEY.
-- search_console_properties:  the properties that account can read.
-- search_console_domain_links: which property serves which domain.
-- search_console_daily:       stored daily numbers, scope 'overall' or 'generativeAi'.
--
-- Safe while the old code runs: only new tables, the old code never reads them.
-- Rollback (after the old code is back):
--   DROP TABLE search_console_daily, search_console_domain_links,
--              search_console_properties, search_console_connections;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/searchConsole.ts. Constraint and index names match the names
-- drizzle-kit gives, so a later push sees no difference.
-- In production the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS search_console_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  google_sub varchar(255) NOT NULL,
  google_email varchar(320) NOT NULL,
  refresh_token_enc text NOT NULL,
  status varchar(16) DEFAULT 'active' NOT NULL,
  last_error text,
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  updated_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT search_console_connections_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_search_console_connections_user_sub
  ON search_console_connections USING btree (user_id, google_sub);

CREATE TABLE IF NOT EXISTS search_console_properties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  connection_id uuid NOT NULL,
  user_id uuid NOT NULL,
  site_url varchar(2048) NOT NULL,
  permission_level varchar(32) NOT NULL,
  last_synced_at timestamp with time zone,
  last_error text,
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  updated_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT search_console_properties_connection_id_search_console_connections_id_fk
    FOREIGN KEY (connection_id) REFERENCES public.search_console_connections(id) ON DELETE CASCADE,
  CONSTRAINT search_console_properties_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_search_console_properties_connection_site
  ON search_console_properties USING btree (connection_id, site_url);
CREATE INDEX IF NOT EXISTS idx_search_console_properties_user_id
  ON search_console_properties USING btree (user_id);

CREATE TABLE IF NOT EXISTS search_console_domain_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  domain_id uuid NOT NULL,
  property_id uuid NOT NULL,
  filtered boolean DEFAULT false NOT NULL,
  history_loaded_at timestamp with time zone,
  last_synced_at timestamp with time zone,
  last_error text,
  history_lost_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT NOW() NOT NULL,
  updated_at timestamp with time zone DEFAULT NOW() NOT NULL,
  CONSTRAINT search_console_domain_links_domain_id_unique UNIQUE (domain_id),
  CONSTRAINT search_console_domain_links_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE,
  CONSTRAINT search_console_domain_links_property_id_search_console_properties_id_fk
    FOREIGN KEY (property_id) REFERENCES public.search_console_properties(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_search_console_domain_links_property_id
  ON search_console_domain_links USING btree (property_id);

CREATE TABLE IF NOT EXISTS search_console_daily (
  domain_id uuid NOT NULL,
  property_id uuid NOT NULL,
  date date NOT NULL,
  scope varchar(16) NOT NULL,
  clicks integer DEFAULT 0 NOT NULL,
  impressions integer DEFAULT 0 NOT NULL,
  CONSTRAINT search_console_daily_domain_id_date_scope_pk PRIMARY KEY (domain_id, date, scope),
  CONSTRAINT search_console_daily_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE,
  CONSTRAINT search_console_daily_property_id_search_console_properties_id_fk
    FOREIGN KEY (property_id) REFERENCES public.search_console_properties(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_search_console_daily_property_id
  ON search_console_daily USING btree (property_id);
