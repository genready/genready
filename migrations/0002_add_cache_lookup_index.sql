CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_analysis_reports_cache_lookup
  ON analysis_reports (url, content_hash, status, created_at DESC);
