-- The main text of the raw HTML and of the rendered page, as markdown. Stored
-- only when the JS gap was counted on the main text because the AI text
-- extractor kept under 20% of one of the two pages. The report's Fast and
-- Deep Crawler views show them, so each view, its word count and the JS gap
-- card agree. Null for every other report.
--
-- Safe while the old code runs: it never reads or writes these columns.
-- Rollback: ALTER TABLE analysis_reports DROP COLUMN main_text_markdown,
--   DROP COLUMN main_text_static_markdown;
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE analysis_reports ADD COLUMN IF NOT EXISTS main_text_markdown text;
ALTER TABLE analysis_reports ADD COLUMN IF NOT EXISTS main_text_static_markdown text;
