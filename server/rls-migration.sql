-- Enable RLS on analysis_reports table
ALTER TABLE analysis_reports ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist (for idempotency)
DROP POLICY IF EXISTS "Users can view their own reports" ON analysis_reports;
DROP POLICY IF EXISTS "Users can create their own reports" ON analysis_reports;
DROP POLICY IF EXISTS "Users can update their own reports" ON analysis_reports;
DROP POLICY IF EXISTS "Users can delete their own reports" ON analysis_reports;
DROP POLICY IF EXISTS "Admins can view all reports" ON analysis_reports;
DROP POLICY IF EXISTS "Admins can manage all reports" ON analysis_reports;
DROP POLICY IF EXISTS "Public reports can be viewed by anyone" ON analysis_reports;

-- Policy: Users can view their own reports
CREATE POLICY "Users can view their own reports" 
ON analysis_reports FOR SELECT 
USING (user_id = current_setting('app.user_id', true)::varchar);

-- Policy: Users can create their own reports
CREATE POLICY "Users can create their own reports"
ON analysis_reports FOR INSERT
WITH CHECK (user_id = current_setting('app.user_id', true)::varchar);

-- Policy: Users can update their own reports
CREATE POLICY "Users can update their own reports"
ON analysis_reports FOR UPDATE
USING (user_id = current_setting('app.user_id', true)::varchar)
WITH CHECK (user_id = current_setting('app.user_id', true)::varchar);

-- Policy: Users can delete their own reports
CREATE POLICY "Users can delete their own reports"
ON analysis_reports FOR DELETE
USING (user_id = current_setting('app.user_id', true)::varchar);

-- Policy: Admins can view all reports
CREATE POLICY "Admins can view all reports"
ON analysis_reports FOR SELECT
USING (current_setting('app.user_role', true) = 'admin');

-- Policy: Admins can manage all reports
CREATE POLICY "Admins can manage all reports"
ON analysis_reports FOR ALL
USING (current_setting('app.user_role', true) = 'admin')
WITH CHECK (current_setting('app.user_role', true) = 'admin');

-- Policy: Public reports (no userId) can be viewed by anyone (for legacy data)
CREATE POLICY "Public reports can be viewed by anyone"
ON analysis_reports FOR SELECT
USING (user_id IS NULL);

-- Enable RLS on analysis_results table (inherits access through report relationship)
ALTER TABLE analysis_results ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist
DROP POLICY IF EXISTS "Users can manage results for their reports" ON analysis_results;
DROP POLICY IF EXISTS "Admins can manage all results" ON analysis_results;

-- Policy: Users can manage results for their own reports
CREATE POLICY "Users can manage results for their reports"
ON analysis_results FOR ALL
USING (EXISTS (
  SELECT 1 FROM analysis_reports 
  WHERE analysis_reports.id = analysis_results.report_id 
  AND (
    analysis_reports.user_id = current_setting('app.user_id', true)::varchar
    OR analysis_reports.user_id IS NULL
  )
));

-- Policy: Admins can manage all results
CREATE POLICY "Admins can manage all results"
ON analysis_results FOR ALL
USING (current_setting('app.user_role', true) = 'admin');

-- Function to set current user context for RLS
CREATE OR REPLACE FUNCTION set_current_user_context(p_user_id VARCHAR, p_user_role VARCHAR)
RETURNS void AS $$
BEGIN
  PERFORM set_config('app.user_id', p_user_id, false);
  PERFORM set_config('app.user_role', p_user_role, false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute permission on the function
GRANT EXECUTE ON FUNCTION set_current_user_context(VARCHAR, VARCHAR) TO PUBLIC;