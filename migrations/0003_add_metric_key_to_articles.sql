-- Add metric_key column to articles table for linking help articles to report metrics
ALTER TABLE articles ADD COLUMN IF NOT EXISTS metric_key VARCHAR(80);
CREATE INDEX IF NOT EXISTS idx_articles_metric_key ON articles (metric_key);
