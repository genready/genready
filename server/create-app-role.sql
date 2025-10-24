-- Create a new database role for the application without BYPASSRLS privilege
-- This role will be subject to RLS policies

-- Step 1: Create the new role
CREATE ROLE app_user WITH LOGIN PASSWORD 'CHANGE_THIS_PASSWORD';

-- Step 2: Grant connection privileges
GRANT CONNECT ON DATABASE postgres TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;

-- Step 3: Grant table privileges for existing tables
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;

-- Step 4: Grant sequence privileges (for auto-incrementing IDs)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;

-- Step 5: Set default privileges for future tables
ALTER DEFAULT PRIVILEGES IN SCHEMA public 
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public 
  GRANT USAGE, SELECT ON SEQUENCES TO app_user;

-- Step 6: Verify the role doesn't have BYPASSRLS
-- This query should show rolbypassrls = false
SELECT 
  rolname,
  rolcanlogin,
  rolbypassrls
FROM pg_roles
WHERE rolname = 'app_user';

-- Step 7: Test that RLS will apply to this role
-- Connect as app_user and try to query analysis_reports
-- You should only see reports based on the RLS policies