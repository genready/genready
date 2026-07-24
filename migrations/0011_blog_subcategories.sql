-- Blog subcategories (topics): an admin-managed taxonomy for organizing blog posts.
-- Distinct from articles.category ('blog' | 'help'), which is the content type.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/articles.ts.
-- In production the schema is applied by `drizzle-kit push`.
--
-- Seeding the starter taxonomy and backfilling existing posts is a data step, not a
-- schema step: run `npx tsx scripts/seed-blog-subcategories.ts` after this migration.

CREATE TABLE IF NOT EXISTS blog_subcategories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(60) NOT NULL,
  slug varchar(80) NOT NULL UNIQUE,
  color varchar(40) NOT NULL DEFAULT 'slate',
  description varchar(200),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blog_subcategories_sort ON blog_subcategories (sort_order);

ALTER TABLE articles
  ADD COLUMN IF NOT EXISTS subcategory_id uuid REFERENCES blog_subcategories (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_articles_subcategory_id ON articles (subcategory_id);
