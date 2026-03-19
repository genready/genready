/**
 * One-time migration: encrypt all existing plaintext webhook secrets.
 *
 * Usage:
 *   npx tsx scripts/encrypt-webhook-secrets.ts
 *
 * Safe to run multiple times — skips already-encrypted rows.
 */
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load .env manually (no dotenv dependency)
const envPath = resolve(__dirname, "../.env");
const envContent = readFileSync(envPath, "utf8");
for (const line of envContent.split("\n")) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const eqIdx = trimmed.indexOf("=");
  if (eqIdx === -1) continue;
  const key = trimmed.slice(0, eqIdx);
  const val = trimmed.slice(eqIdx + 1);
  if (!process.env[key]) process.env[key] = val;
}

import pg from "pg";
const { Pool } = pg;
import { encryptSecret, isEncrypted } from "../server/lib/crypto";

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    const { rows } = await pool.query<{ id: string; secret: string }>(
      "SELECT id, secret FROM api_webhooks"
    );

    console.log(`Found ${rows.length} webhook(s).`);

    let encrypted = 0;
    let skipped = 0;

    for (const row of rows) {
      if (isEncrypted(row.secret)) {
        skipped++;
        continue;
      }

      const enc = encryptSecret(row.secret);
      await pool.query("UPDATE api_webhooks SET secret = $1 WHERE id = $2", [enc, row.id]);
      encrypted++;
    }

    console.log(`Encrypted: ${encrypted}, Skipped (already encrypted): ${skipped}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
