// Script to disable FORCE ROW LEVEL SECURITY
// This allows the app to work with neondb_owner until app_user role is configured
import { pool } from "./db";

async function disableForceRLS() {
  console.log("🔧 Disabling FORCE ROW LEVEL SECURITY...\n");
  
  const client = await pool.connect();
  
  try {
    // Remove FORCE RLS (allows neondb_owner to bypass policies as intended)
    await client.query("ALTER TABLE analysis_reports NO FORCE ROW LEVEL SECURITY");
    await client.query("ALTER TABLE analysis_results NO FORCE ROW LEVEL SECURITY");
    
    console.log("✅ FORCE ROW LEVEL SECURITY disabled");
    console.log("\n📝 What this means:");
    console.log("- With neondb_owner role: RLS is bypassed (app works normally)");
    console.log("- With app_user role: RLS is enforced (data is isolated)");
    console.log("\n💡 To enable full RLS protection:");
    console.log("1. Update DATABASE_URL to use app_user role");
    console.log("2. Restart the application");
    
  } catch (error) {
    console.error("❌ Error:", error);
  } finally {
    client.release();
    await pool.end();
  }
}

disableForceRLS();