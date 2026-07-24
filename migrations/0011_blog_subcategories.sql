-- Blog subcategories (topics): an admin-managed taxonomy for organizing blog posts.
-- Distinct from articles.category ('blog' | 'help'), which is the content type.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/articles.ts.
-- In production the schema is applied by `drizzle-kit push`; this file additionally
-- carries the seed rows and backfill, which push does not perform.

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

-- Seed the starter taxonomy (mirrors the subcategories already used in the Den blog).
INSERT INTO blog_subcategories (name, slug, color, sort_order) VALUES
  ('AI Readiness',    'ai-readiness',    'violet', 1),
  ('GEO',             'geo',             'cyan',   2),
  ('AI News',         'ai-news',         'amber',  3),
  ('How-to',          'how-to',          'emerald',4),
  ('Structured Data', 'structured-data', 'blue',   5)
ON CONFLICT (slug) DO NOTHING;

-- Conservative best-effort backfill for existing blog posts. Only assigns a topic
-- when the title clearly signals it; everything else stays NULL (uncategorized) for
-- the author to set in the admin panel. Never overwrites an existing assignment.
UPDATE articles a
SET subcategory_id = s.id
FROM blog_subcategories s
WHERE a.category = 'blog'
  AND a.subcategory_id IS NULL
  AND s.slug = 'how-to'
  AND a.title ILIKE 'how to %';

UPDATE articles a
SET subcategory_id = s.id
FROM blog_subcategories s
WHERE a.category = 'blog'
  AND a.subcategory_id IS NULL
  AND s.slug = 'ai-readiness'
  AND (a.title ILIKE '%agent readiness%' OR a.title ILIKE '%agent-ready%');

UPDATE articles a
SET subcategory_id = s.id
FROM blog_subcategories s
WHERE a.category = 'blog'
  AND a.subcategory_id IS NULL
  AND s.slug = 'geo'
  AND (a.title ILIKE '%generative engine%' OR a.title ILIKE '% geo %' OR a.title ILIKE 'geo %' OR a.title ILIKE '% geo');
