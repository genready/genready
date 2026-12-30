-- Who made an event: person, agent, bot or internal (server/services/traffic.ts).
-- The admin page counts people only. Rows from before this change have NULL
-- until scripts/label-old-events.ts labels them.
--
-- Safe while the old code runs: 1 new nullable column that it never reads.
-- Rollback (after the old code is back):
--   ALTER TABLE app_events DROP COLUMN traffic;
--
-- The DDL is idempotent and mirrors shared/schemas/analytics.ts. In production
-- the schema is applied by `drizzle-kit push`.

ALTER TABLE app_events ADD COLUMN IF NOT EXISTS traffic varchar(10);
