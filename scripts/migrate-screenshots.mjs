/**
 * One-shot migration: extract base64 screenshot_data from DB to disk files,
 * migrate old-path URLs to canonical path, then null out screenshot_data.
 */
import pg from 'pg';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env
const envPath = path.join(__dirname, '..', '.env');
const envContent = await fs.readFile(envPath, 'utf8');
const env = {};
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eq = trimmed.indexOf('=');
  if (eq === -1) continue;
  let val = trimmed.slice(eq + 1).trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
  env[trimmed.slice(0, eq).trim()] = val;
}

const DATABASE_URL = env.DATABASE_URL;
if (!DATABASE_URL) throw new Error('DATABASE_URL not found in .env');

const { Pool } = pg;
const pool = new Pool({ connectionString: DATABASE_URL });

const uploadsDir = path.join(__dirname, '..', 'uploads', 'screenshots');
await fs.mkdir(uploadsDir, { recursive: true });

console.log('=== Screenshot Migration ===\n');

// --- Step 1: Extract base64 screenshot_data to disk ---
const legacyRes = await pool.query(
  `SELECT id, screenshot_data FROM analysis_reports WHERE screenshot_data IS NOT NULL`
);

console.log(`Found ${legacyRes.rows.length} report(s) with base64 screenshot_data in DB`);

for (const row of legacyRes.rows) {
  const { id, screenshot_data } = row;
  // screenshot_data is like "data:image/jpeg;base64,/9j/..."
  const match = screenshot_data.match(/^data:(image\/\w+);base64,(.+)$/s);
  if (!match) {
    console.warn(`  [SKIP] ${id} — unexpected data format`);
    continue;
  }
  const mimeType = match[1]; // e.g. "image/jpeg"
  const ext = mimeType.split('/')[1] || 'jpg';
  const base64Data = match[2];
  const buffer = Buffer.from(base64Data, 'base64');
  const filename = `${id}.${ext}`;
  const filePath = path.join(uploadsDir, filename);
  await fs.writeFile(filePath, buffer);
  const url = `/uploads/screenshots/${filename}`;
  await pool.query(
    `UPDATE analysis_reports SET screenshot_url = $1, screenshot_data = NULL WHERE id = $2`,
    [url, id]
  );
  console.log(`  ✅ ${id} → saved ${buffer.length} bytes → ${url}`);
}

// --- Step 2: Migrate old-path URLs ---
const oldPathRes = await pool.query(
  `SELECT id, screenshot_url FROM analysis_reports WHERE screenshot_url LIKE '%attached_assets%'`
);

console.log(`\nFound ${oldPathRes.rows.length} report(s) with old attached_assets path`);

for (const row of oldPathRes.rows) {
  const { id, screenshot_url } = row;
  // Determine old file path on disk
  const oldFilePath = path.join(__dirname, '..', screenshot_url);
  const ext = path.extname(screenshot_url) || '.jpg';
  const newFilename = `${id}${ext}`;
  const newFilePath = path.join(uploadsDir, newFilename);
  const newUrl = `/uploads/screenshots/${newFilename}`;

  try {
    await fs.copyFile(oldFilePath, newFilePath);
    await pool.query(
      `UPDATE analysis_reports SET screenshot_url = $1 WHERE id = $2`,
      [newUrl, id]
    );
    console.log(`  ✅ ${id} → copied to ${newUrl}`);
  } catch (e) {
    console.warn(`  [WARN] ${id} — could not copy file: ${e.message}`);
    // Still update the URL if source file doesn't exist — it was already broken
  }
}

// --- Step 3: Summary ---
const stats = await pool.query(
  `SELECT COUNT(*) as total, COUNT(screenshot_url) as has_url, COUNT(screenshot_data) as has_data FROM analysis_reports`
);
console.log('\n=== Final State ===');
console.log(`Total reports:         ${stats.rows[0].total}`);
console.log(`With screenshot_url:   ${stats.rows[0].has_url}`);
console.log(`With screenshot_data:  ${stats.rows[0].has_data} (should be 0)`);

await pool.end();
console.log('\nDone.');
