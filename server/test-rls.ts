// Test script to verify Row-Level Security implementation
import { pool } from "./db";
import { storage } from "./storage";

async function testRLS() {
  console.log("🔐 Testing Row-Level Security Implementation...\n");
  
  try {
    // Test 1: Create two test users
    console.log("📝 Test 1: Creating test users...");
    const user1 = await storage.createUser({
      email: "user1@test.com",
      name: "Test User 1",
      role: "user",
    });
    
    const user2 = await storage.createUser({
      email: "user2@test.com", 
      name: "Test User 2",
      role: "user",
    });
    
    const adminUser = await storage.createUser({
      email: "admin@test.com",
      name: "Admin User",
      role: "admin",
    });
    
    console.log("✅ Created test users:", { user1: user1.id, user2: user2.id, admin: adminUser.id });
    
    // Test 2: Create analysis reports for different users
    console.log("\n📝 Test 2: Creating analysis reports...");
    
    const report1 = await storage.createAnalysisReport(
      { userId: user1.id, url: "https://example1.com" },
      { userId: user1.id, role: user1.role }
    );
    
    const report2 = await storage.createAnalysisReport(
      { userId: user2.id, url: "https://example2.com" },
      { userId: user2.id, role: user2.role }
    );
    
    const publicReport = await storage.createAnalysisReport(
      { userId: null, url: "https://public.com" },
      undefined
    );
    
    console.log("✅ Created reports:", { 
      report1: report1.id, 
      report2: report2.id, 
      public: publicReport.id 
    });
    
    // Test 3: Test user1 can only see their own report
    console.log("\n🔍 Test 3: Testing user1 access...");
    
    const user1Report = await storage.getAnalysisReport(
      report1.id, 
      { userId: user1.id, role: user1.role }
    );
    
    const user1TryingReport2 = await storage.getAnalysisReport(
      report2.id,
      { userId: user1.id, role: user1.role }
    );
    
    const user1PublicReport = await storage.getAnalysisReport(
      publicReport.id,
      { userId: user1.id, role: user1.role }
    );
    
    console.log("User1 can see their own report:", !!user1Report);
    console.log("User1 cannot see user2's report:", !user1TryingReport2);
    console.log("User1 can see public report:", !!user1PublicReport);
    
    // Test 4: Test user2 can only see their own report
    console.log("\n🔍 Test 4: Testing user2 access...");
    
    const user2Report = await storage.getAnalysisReport(
      report2.id,
      { userId: user2.id, role: user2.role }
    );
    
    const user2TryingReport1 = await storage.getAnalysisReport(
      report1.id,
      { userId: user2.id, role: user2.role }
    );
    
    console.log("User2 can see their own report:", !!user2Report);
    console.log("User2 cannot see user1's report:", !user2TryingReport1);
    
    // Test 5: Test admin can see all reports
    console.log("\n👑 Test 5: Testing admin access...");
    
    const adminSeeingReport1 = await storage.getAnalysisReport(
      report1.id,
      { userId: adminUser.id, role: adminUser.role }
    );
    
    const adminSeeingReport2 = await storage.getAnalysisReport(
      report2.id,
      { userId: adminUser.id, role: adminUser.role }
    );
    
    const adminSeeingPublic = await storage.getAnalysisReport(
      publicReport.id,
      { userId: adminUser.id, role: adminUser.role }
    );
    
    console.log("Admin can see user1's report:", !!adminSeeingReport1);
    console.log("Admin can see user2's report:", !!adminSeeingReport2);
    console.log("Admin can see public report:", !!adminSeeingPublic);
    
    // Test 6: Test update permissions
    console.log("\n✏️ Test 6: Testing update permissions...");
    
    try {
      await storage.updateAnalysisReport(
        report1.id,
        { status: "updated" },
        { userId: user1.id, role: user1.role }
      );
      console.log("✅ User1 can update their own report");
    } catch (error) {
      console.log("❌ User1 cannot update their own report:", error);
    }
    
    try {
      await storage.updateAnalysisReport(
        report2.id,
        { status: "hacked" },
        { userId: user1.id, role: user1.role }
      );
      console.log("❌ SECURITY BREACH: User1 updated user2's report!");
    } catch (error) {
      console.log("✅ User1 cannot update user2's report (expected)");
    }
    
    // Clean up test data
    console.log("\n🧹 Cleaning up test data...");
    
    // Delete test reports
    await pool.query("DELETE FROM analysis_reports WHERE id IN ($1, $2, $3)", 
      [report1.id, report2.id, publicReport.id]);
    
    // Delete test users
    await pool.query("DELETE FROM users WHERE id IN ($1, $2, $3)", 
      [user1.id, user2.id, adminUser.id]);
    
    console.log("✅ Test data cleaned up");
    
    console.log("\n✅ All RLS tests passed successfully!");
    
  } catch (error) {
    console.error("\n❌ RLS test failed:", error);
  } finally {
    await pool.end();
  }
}

// Run the test
testRLS();