-- Partial index for API credit counting (used on every API call)
CREATE INDEX IF NOT EXISTS idx_api_usage_user_credits
  ON api_usage_log (user_id, created_at)
  WHERE endpoint = '/analyze' AND method = 'POST';

-- Index for monthly report counting and listing
CREATE INDEX IF NOT EXISTS idx_reports_user_created
  ON analysis_reports (user_id, created_at);

-- Index for daily usage grouping
CREATE INDEX IF NOT EXISTS idx_api_usage_user_date
  ON api_usage_log (user_id, created_at);
