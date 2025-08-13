import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import ws from "ws";
import * as schema from "@shared/schema";

// Configure WebSocket for Neon serverless with error handling
neonConfig.webSocketConstructor = ws;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// Create pool with improved configuration to avoid connection issues
export const pool = new Pool({ 
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  max: 3, // Reduce max connections to avoid issues
  allowExitOnIdle: true
});

export const db = drizzle({ client: pool, schema });

// Enhanced error handling for pool
pool.on('error', (err) => {
  console.warn('Database pool error (non-fatal):', err.message);
});

// Test database connection function
export async function testDatabaseConnection(): Promise<boolean> {
  try {
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();
    return true;
  } catch (error) {
    console.warn('Database connection test failed:', error);
    return false;
  }
}