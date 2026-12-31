-- When an account started, changed its plan, paid first, was cancelled and went
-- away (server/services/accountHistory.ts). app_events is deleted after 12
-- months and with the account, so it cannot show how many accounts stay.
--
-- Safe while the old code runs: a new table that it never reads.
-- Rollback (after the old code is back):
--   DROP TABLE account_history;
--
-- The DDL is idempotent and mirrors shared/schemas/analytics.ts. In production
-- the schema is applied by `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS account_history (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  kind varchar(24) NOT NULL,
  from_plan varchar(20),
  to_plan varchar(20),
  trial boolean,
  paid boolean,
  detail varchar(32),
  account_age_days integer,
  days_on_plan integer,
  finished_scans integer,
  internal boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_account_history_user ON account_history (user_id);
CREATE INDEX IF NOT EXISTS idx_account_history_kind_created ON account_history (kind, created_at);
