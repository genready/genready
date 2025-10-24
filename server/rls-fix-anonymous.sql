-- Fix RLS to allow anonymous users to create public reports
-- This should be run as neondb_owner (table owner)

-- Remove FORCE ROW LEVEL SECURITY temporarily
-- This allows neondb_owner to bypass RLS until app_user role is used
ALTER TABLE analysis_reports NO FORCE ROW LEVEL SECURITY;
ALTER TABLE analysis_results NO FORCE ROW LEVEL SECURITY;

-- Add policy for anonymous users to create public reports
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

-- Update the existing user insert policy to be more specific
DROP POLICY IF EXISTS "Users can create their own reports" ON analysis_reports;
CREATE POLICY "Users can create their own reports"
ON analysis_reports FOR INSERT
TO PUBLIC
WITH CHECK (
  user_id IS NOT NULL
  AND user_id = current_setting('app.user_id', true)::varchar
);

-- Verify policies are set up correctly
SELECT 
  schemaname,
  tablename,
  policyname,
  cmd,
  qual,
  with_check
FROM pg_policies 
WHERE tablename = 'analysis_reports'
ORDER BY policyname;