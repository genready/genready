-- AI tracking spend ledger (phase 3a). One row per UTC day and run kind: the
-- vendor credits charged and the free snapshots started on that day.
-- The spend cap reads this table and not ai_tracking_runs, because the deletion
-- of an account or a domain deletes its runs, but the money stays spent.
-- The table holds no user, no domain and no foreign key. Kept forever.
--
-- Safe while the old code runs: a new table only, the old code never reads it.
-- Rollback (after the old code is back): DROP TABLE ai_spend_daily;
--
-- DDL below is idempotent and mirrors the Drizzle schema in
-- shared/schemas/aiTracking.ts. In production the schema is applied by
-- `drizzle-kit push`.

CREATE TABLE IF NOT EXISTS ai_spend_daily (
  day date NOT NULL,
  kind varchar(16) NOT NULL,
  credits integer DEFAULT 0 NOT NULL,
  snapshots_started integer DEFAULT 0 NOT NULL,
  CONSTRAINT ai_spend_daily_day_kind_pk PRIMARY KEY (day, kind)
);
