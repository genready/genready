-- The rendered page's visible text, line by line, with each line's word count
-- and whether it is missing from the raw HTML: [{text, words, missing}]. The
-- JS gap is measured on these lines, and the report's Fast and Deep Crawler
-- views show them, so the views, their word counts and the gap card agree.
-- Null when the page was not rendered in a browser.
--
-- Safe while the old code runs: it never reads or writes the column.
-- Rollback: ALTER TABLE analysis_reports DROP COLUMN visible_text_lines;
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE analysis_reports ADD COLUMN IF NOT EXISTS visible_text_lines jsonb;
