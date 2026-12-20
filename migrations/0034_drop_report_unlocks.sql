-- Drop report_unlocks (pricing pivot, migration 0007). It held the first
-- full-report grant per user and domain. The code stopped reading and writing
-- it in the guardrail pricing (every signed-in account gets the fix checklist).
-- The last row is from 2026-11-11. The Drizzle schema no longer declares it.
--
-- Run this BEFORE the deploy of the code that removes the schema file.
-- Otherwise `drizzle-kit push` in the deploy sees a table with rows that is
-- not in the schema and asks to confirm a data-loss drop, with no terminal.
-- Safe while the old code runs: the old code never reads or writes the table.
-- Rollback: recreate it with the DDL in 0007_pricing_pivot.sql (rows are lost).
--
-- In production the schema is applied by `drizzle-kit push`.

DROP TABLE IF EXISTS report_unlocks;
