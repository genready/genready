-- Run this in your Neon dashboard SQL editor as the database owner
-- This allows the app to work with anonymous users creating public reports

-- 1. Remove FORCE ROW LEVEL SECURITY (allows proper policy evaluation)
ALTER TABLE analysis_reports NO FORCE ROW LEVEL SECURITY;
ALTER TABLE analysis_results NO FORCE ROW LEVEL SECURITY;

-- 2. Add policy for anonymous users to create public reports
DROP POLICY IF EXISTS "Anonymous users can create public reports" ON analysis_reports;
CREATE POLICY "Anonymous users can create public reports"
ON analysis_reports FOR INSERT
TO PUBLIC
WITH CHECK (
  user_id IS NULL 
  AND (
    current_setting('app.user_id', true) IS NULL 
    OR current_setting('app.user_id', true) = ''
  )
);

-- 3. Update the existing user insert policy to be more specific
DROP POLICY IF EXISTS "Users can create their own reports" ON analysis_reports;
CREATE POLICY "Users can create their own reports"
ON analysis_reports FOR INSERT
TO PUBLIC
WITH CHECK (
  user_id IS NOT NULL
  AND user_id = current_setting('app.user_id', true)::varchar
);

-- 4. Verify setup
SELECT 
  'RLS Status' as check_type,
  tablename,
  rowsecurity as rls_enabled
FROM pg_tables
WHERE tablename IN ('analysis_reports', 'analysis_results');

SELECT 
  'Policies' as check_type,
  policyname,
  cmd,
  substring(qual from 1 for 50) as using_clause,
  substring(with_check from 1 for 50) as with_check_clause
FROM pg_policies 
WHERE tablename = 'analysis_reports'
ORDER BY policyname;