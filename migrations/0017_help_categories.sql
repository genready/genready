-- Help center categories, stored on the article instead of hardcoded in
-- client/src/pages/help-list.tsx. The category ids live in
-- shared/helpCategories.ts; help_category stays nullable free text so an
-- unassigned article lands in the page's "More articles" bucket rather than
-- disappearing.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/articles.ts.
-- In production the schema is applied by `drizzle-kit push`.
--
-- Assigning categories to the existing help articles is a data step, not a
-- schema step: run `npx tsx scripts/seed-help-articles.ts --categories` after
-- this migration. It writes only help_category and help_order, never content.

ALTER TABLE articles ADD COLUMN IF NOT EXISTS help_category varchar(40);
ALTER TABLE articles ADD COLUMN IF NOT EXISTS help_order integer NOT NULL DEFAULT 0;
