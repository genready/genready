// Script to add RLS policy for anonymous users to create public reports
import { pool } from "./db";

async function addAnonymousRLSPolicy() {
  console.log("🔧 Adding RLS policy for anonymous users...\n");
  
  const client = await pool.connect();
  
  try {
    // Check if policy already exists
    const existingPolicy = await client.query(`
      SELECT 1 FROM pg_policies 
      WHERE tablename = 'analysis_reports' 
      AND policyname = 'Anonymous users can create public reports'
    `);
    
    if (existingPolicy.rows.length > 0) {
      console.log("✅ Policy already exists, skipping creation");
    } else {
      // Add policy to allow anonymous users to create public reports
      await client.query(`
        CREATE POLICY "Anonymous users can create public reports"
        ON analysis_reports
        FOR INSERT
        WITH CHECK (user_id IS NULL)
      `);
      
      console.log("✅ Anonymous user RLS policy added successfully");
    }
    
    console.log("\n📝 What this means:");
    console.log("- Anonymous users can now create reports where user_id IS NULL");
    console.log("- These public reports can be viewed by anyone");
    console.log("- Authenticated users can still create their own reports");
    
  } catch (error) {
    console.error("❌ Error:", error);
  } finally {
    client.release();
    await pool.end();
  }
}

addAnonymousRLSPolicy();
