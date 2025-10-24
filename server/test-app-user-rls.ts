// Test RLS with the new app_user role
import { Pool } from '@neondatabase/serverless';

async function testAppUserRLS() {
  console.log("🔐 Testing RLS with app_user role...\n");
  
  // Create two connections: one as neondb_owner (current), one as app_user
  const ownerPool = new Pool({
    connectionString: process.env.DATABASE_URL
  });
  
  // Parse existing URL and create app_user connection
  const url = new URL(process.env.DATABASE_URL!);
  url.username = 'app_user';
  url.password = 'ChangeThisSecurePassword123!@#';
  
  const appUserPool = new Pool({
    connectionString: url.toString()
  });
  
  const ownerClient = await ownerPool.connect();
  const appUserClient = await appUserPool.connect();
  
  try {
    
    console.log("📝 Step 1: Creating test data as owner...");
    
    // Create test users as owner
    const user1Result = await ownerClient.query(`
      INSERT INTO users (username, password_hash, role)
      VALUES ('test_rls_user1', 'hash1', 'user')
      RETURNING id, username
    `);
    
    const user2Result = await ownerClient.query(`
      INSERT INTO users (username, password_hash, role)
      VALUES ('test_rls_user2', 'hash2', 'user')
      RETURNING id, username
    `);
    
    const adminResult = await ownerClient.query(`
      INSERT INTO users (username, password_hash, role)
      VALUES ('test_rls_admin', 'hash3', 'admin')
      RETURNING id, username
    `);
    
    const user1Id = user1Result.rows[0].id;
    const user2Id = user2Result.rows[0].id;
    const adminId = adminResult.rows[0].id;
    
    console.log(`✅ Created users: user1=${user1Id}, user2=${user2Id}, admin=${adminId}`);
    
    // Create test reports as owner
    const report1 = await ownerClient.query(`
      INSERT INTO analysis_reports (user_id, url, status, created_at)
      VALUES ($1, 'https://user1-test.com', 'completed', NOW())
      RETURNING id, user_id, url
    `, [user1Id]);
    
    const report2 = await ownerClient.query(`
      INSERT INTO analysis_reports (user_id, url, status, created_at)
      VALUES ($1, 'https://user2-test.com', 'completed', NOW())
      RETURNING id, user_id, url
    `, [user2Id]);
    
    const publicReport = await ownerClient.query(`
      INSERT INTO analysis_reports (user_id, url, status, created_at)
      VALUES (NULL, 'https://public-test.com', 'completed', NOW())
      RETURNING id, user_id, url
    `);
    
    console.log("✅ Created test reports\n");
    
    console.log("🔍 Step 2: Testing access as app_user with user1 context...");
    
    // Set context for user1
    await appUserClient.query("SELECT set_config('app.user_id', $1, false)", [user1Id]);
    await appUserClient.query("SELECT set_config('app.user_role', 'user', false)");
    
    // Try to select all reports
    const user1Access = await appUserClient.query(`
      SELECT id, user_id, url 
      FROM analysis_reports 
      ORDER BY created_at DESC
    `);
    
    console.log(`User1 can see ${user1Access.rows.length} reports:`);
    user1Access.rows.forEach(r => {
      console.log(`  - ${r.url} (owner: ${r.user_id || 'public'})`);
    });
    
    // Verify user1 can only see their own report and public report
    const user1CanSeeOwn = user1Access.rows.some(r => r.id === report1.rows[0].id);
    const user1CannotSeeOthers = !user1Access.rows.some(r => r.id === report2.rows[0].id);
    const user1CanSeePublic = user1Access.rows.some(r => r.id === publicReport.rows[0].id);
    
    console.log(`\n✓ User1 can see their own report: ${user1CanSeeOwn}`);
    console.log(`✓ User1 cannot see user2's report: ${user1CannotSeeOthers}`);
    console.log(`✓ User1 can see public report: ${user1CanSeePublic}`);
    
    console.log("\n🔍 Step 3: Testing access as app_user with admin context...");
    
    // Set context for admin
    await appUserClient.query("SELECT set_config('app.user_id', $1, false)", [adminId]);
    await appUserClient.query("SELECT set_config('app.user_role', 'admin', false)");
    
    // Try to select all reports
    const adminAccess = await appUserClient.query(`
      SELECT id, user_id, url 
      FROM analysis_reports 
      ORDER BY created_at DESC
    `);
    
    console.log(`Admin can see ${adminAccess.rows.length} reports:`);
    adminAccess.rows.forEach(r => {
      console.log(`  - ${r.url} (owner: ${r.user_id || 'public'})`);
    });
    
    console.log("\n🔍 Step 4: Testing update permissions...");
    
    // Set back to user1 context
    await appUserClient.query("SELECT set_config('app.user_id', $1, false)", [user1Id]);
    await appUserClient.query("SELECT set_config('app.user_role', 'user', false)");
    
    // Try to update own report
    try {
      await appUserClient.query(`
        UPDATE analysis_reports 
        SET url = 'https://user1-updated.com'
        WHERE id = $1
      `, [report1.rows[0].id]);
      console.log("✅ User1 can update their own report");
    } catch (error) {
      console.log("❌ User1 cannot update their own report");
    }
    
    // Try to update other user's report
    try {
      await appUserClient.query(`
        UPDATE analysis_reports 
        SET url = 'https://user2-hacked.com'
        WHERE id = $1
      `, [report2.rows[0].id]);
      console.log("❌ SECURITY BREACH: User1 updated user2's report!");
    } catch (error) {
      console.log("✅ User1 cannot update user2's report (blocked by RLS)");
    }
    
    console.log("\n🎉 RLS TEST SUMMARY:");
    
    if (user1CanSeeOwn && user1CannotSeeOthers && user1CanSeePublic && adminAccess.rows.length >= 3) {
      console.log("✅ RLS is working correctly with app_user role!");
      console.log("✅ Users can only access their own data");
      console.log("✅ Admins can access all data");
      console.log("✅ Public reports are accessible to everyone");
    } else {
      console.log("❌ RLS is NOT working correctly!");
      console.log("⚠️  Check that you're using the app_user connection");
    }
    
    // Cleanup
    console.log("\n🧹 Cleaning up test data...");
    await ownerClient.query(`
      DELETE FROM analysis_reports 
      WHERE url LIKE '%test%' OR url LIKE '%updated%' OR url LIKE '%hacked%'
    `);
    await ownerClient.query(`
      DELETE FROM users 
      WHERE username LIKE 'test_rls_%'
    `);
    
  } catch (error) {
    console.error("❌ Error during test:", error);
  } finally {
    ownerClient.release();
    appUserClient.release();
    await ownerPool.end();
    await appUserPool.end();
  }
}

// Run the test
testAppUserRLS().catch(console.error);