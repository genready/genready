// Debug test for RLS implementation
import { pool } from "./db";

async function debugRLS() {
  console.log("🔍 Debugging RLS Implementation...\n");
  
  const client = await pool.connect();
  
  try {
    // Test 1: Check what happens when we set context
    console.log("📝 Test 1: Setting and checking context...");
    
    // Set context
    await client.query("SELECT set_config('app.user_id', 'test_user_123', false)");
    await client.query("SELECT set_config('app.user_role', 'user', false)");
    
    // Check if context is set
    const contextResult = await client.query(`
      SELECT 
        current_setting('app.user_id', true) as user_id,
        current_setting('app.user_role', true) as user_role
    `);
    
    console.log("Context set to:", contextResult.rows[0]);
    
    // Test 2: Create test data and try to access it
    console.log("\n📝 Test 2: Testing RLS with raw SQL...");
    
    // Create two test reports with different user IDs
    const report1 = await client.query(`
      INSERT INTO analysis_reports (user_id, url, status)
      VALUES ('user_1', 'https://test1.com', 'processing')
      RETURNING id, user_id, url
    `);
    
    const report2 = await client.query(`
      INSERT INTO analysis_reports (user_id, url, status)
      VALUES ('user_2', 'https://test2.com', 'processing')
      RETURNING id, user_id, url
    `);
    
    console.log("Created report 1:", report1.rows[0]);
    console.log("Created report 2:", report2.rows[0]);
    
    // Test 3: Try to access both reports with user_1 context
    console.log("\n📝 Test 3: Testing access with user_1 context...");
    
    // Set context to user_1
    await client.query("SELECT set_config('app.user_id', 'user_1', false)");
    await client.query("SELECT set_config('app.user_role', 'user', false)");
    
    // Try to select all reports
    const user1Access = await client.query(`
      SELECT id, user_id, url 
      FROM analysis_reports 
      WHERE id IN ($1, $2)
    `, [report1.rows[0].id, report2.rows[0].id]);
    
    console.log(`User_1 can see ${user1Access.rows.length} reports:`, user1Access.rows);
    
    // Test 4: Check if policies are actually being evaluated
    console.log("\n📝 Test 4: Checking RLS policy evaluation...");
    
    const policyCheck = await client.query(`
      SELECT 
        id,
        user_id,
        url,
        current_setting('app.user_id', true) as current_context,
        user_id = current_setting('app.user_id', true) as should_see,
        current_setting('app.user_role', true) = 'admin' as is_admin
      FROM analysis_reports
      WHERE id IN ($1, $2)
    `, [report1.rows[0].id, report2.rows[0].id]);
    
    console.log("Policy evaluation:", policyCheck.rows);
    
    // Test 5: Check database user privileges
    console.log("\n📝 Test 5: Checking database user privileges...");
    
    const userPrivs = await client.query(`
      SELECT 
        current_user,
        has_table_privilege(current_user, 'analysis_reports', 'SELECT') as can_select,
        has_table_privilege(current_user, 'analysis_reports', 'INSERT') as can_insert,
        has_table_privilege(current_user, 'analysis_reports', 'UPDATE') as can_update,
        has_table_privilege(current_user, 'analysis_reports', 'DELETE') as can_delete,
        (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) as bypasses_rls
    `);
    
    console.log("User privileges:", userPrivs.rows[0]);
    
    // Clean up
    console.log("\n🧹 Cleaning up test data...");
    await client.query("DELETE FROM analysis_reports WHERE id IN ($1, $2)", 
      [report1.rows[0].id, report2.rows[0].id]);
    
    console.log("✅ Debug complete");
    
  } catch (error) {
    console.error("❌ Debug failed:", error);
  } finally {
    client.release();
    await pool.end();
  }
}

// Run the debug test
debugRLS();