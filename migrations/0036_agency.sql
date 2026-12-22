-- Agency: team seats and client logins (phase 3e).
--
-- clients:          a client of an agency. One owner (a user on an agency
--                   plan), a name that is unique per owner without case.
-- account_members:  a user who works in the account of an owner. Role
--                   'member' is a team seat. Role 'client' is a client login
--                   and needs a client_id. A user is in one team at most.
-- client_sites:     the sites that a client can see. One site has one client.
-- account_invites:  an invite to a team or to a client. Only the hash of the
--                   token is stored. One open invite for each owner and email.
--
-- Safe while the old code runs: only new tables, the old code never reads
-- them.
-- Rollback (after the old code is back):
--   DROP TABLE account_invites, client_sites, account_members, clients;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/agency.ts. Constraint and index names match the names
-- drizzle-kit gives, so a later push sees no difference. In production the
-- schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name varchar(120) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT clients_owner_id_users_id_fk
    FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_clients_owner_name ON clients (owner_id, lower(name));

CREATE TABLE IF NOT EXISTS account_members (
  user_id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  role varchar(16) NOT NULL,
  client_id uuid,
  suspended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT account_members_user_id_users_id_fk
    FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE,
  CONSTRAINT account_members_owner_id_users_id_fk
    FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE,
  CONSTRAINT account_members_client_id_clients_id_fk
    FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE,
  CONSTRAINT account_members_role_check CHECK (role IN ('member', 'client')),
  CONSTRAINT account_members_client_check CHECK ((role = 'client') = (client_id IS NOT NULL)),
  CONSTRAINT account_members_not_self_check CHECK (user_id <> owner_id)
);
CREATE INDEX IF NOT EXISTS idx_account_members_owner_id ON account_members (owner_id);
CREATE INDEX IF NOT EXISTS idx_account_members_client_id ON account_members (client_id);

CREATE TABLE IF NOT EXISTS client_sites (
  domain_id uuid PRIMARY KEY,
  client_id uuid NOT NULL,
  CONSTRAINT client_sites_domain_id_domains_id_fk
    FOREIGN KEY (domain_id) REFERENCES public.domains(id) ON DELETE CASCADE,
  CONSTRAINT client_sites_client_id_clients_id_fk
    FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_client_sites_client_id ON client_sites (client_id);

CREATE TABLE IF NOT EXISTS account_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  email varchar(255) NOT NULL,
  role varchar(16) NOT NULL,
  client_id uuid,
  token_hash varchar(64) NOT NULL,
  invited_by uuid,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT account_invites_token_hash_unique UNIQUE (token_hash),
  CONSTRAINT account_invites_owner_id_users_id_fk
    FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE,
  CONSTRAINT account_invites_client_id_clients_id_fk
    FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE,
  CONSTRAINT account_invites_invited_by_users_id_fk
    FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE SET NULL,
  CONSTRAINT account_invites_role_check CHECK (role IN ('member', 'client')),
  CONSTRAINT account_invites_client_check CHECK ((role = 'client') = (client_id IS NOT NULL)),
  CONSTRAINT account_invites_email_lower_check CHECK (email = lower(email))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_account_invites_open
  ON account_invites (owner_id, email) WHERE accepted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_account_invites_client_id ON account_invites (client_id);
