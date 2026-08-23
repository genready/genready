-- Section-scoped domain analysis.
-- Both columns are additive and nullable. Analyses predating this migration
-- keep sections = NULL and render through the existing byType path.
ALTER TABLE site_analyses ADD COLUMN IF NOT EXISTS sections jsonb;
ALTER TABLE site_analysis_pages ADD COLUMN IF NOT EXISTS section_id varchar(64);

CREATE INDEX IF NOT EXISTS idx_site_analysis_pages_section_id
  ON site_analysis_pages (site_analysis_id, section_id);
