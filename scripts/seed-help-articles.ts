/**
 * Seed script: inserts help articles into the CMS articles table.
 *
 * Run:  npx tsx scripts/seed-help-articles.ts
 *
 * Each article has a unique metricKey linking it to a report metric.
 * Existing articles with the same metricKey are skipped (idempotent).
 *
 * The article definitions live in scripts/seed-data/help-articles.ts.
 */

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load .env manually (no dotenv dependency), matching the other scripts.
// Without this the script cannot reach the database and dies on import.
const envPath = resolve(__dirname, '../.env');
const envContent = readFileSync(envPath, 'utf8');
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eqIdx = trimmed.indexOf('=');
  if (eqIdx === -1) continue;
  const key = trimmed.slice(0, eqIdx);
  const val = trimmed.slice(eqIdx + 1);
  if (!process.env[key]) process.env[key] = val;
}

import { eq } from 'drizzle-orm';

// `server/db` throws at import time when DATABASE_URL is unset, and ESM hoists
// static imports above the loader above, so it has to be pulled in dynamically
// once the environment is populated.
const { db } = await import('../server/db');
const { articles } = await import('../shared/schemas/articles');

// Definitions live in a DB-free module so tests and the drift check can read
// them. Re-exported here for existing importers.
import { allArticles, type SeedArticle } from './seed-data/help-articles';
export { allArticles };
export type { SeedArticle };

/**
 * Existing articles are left alone by default, so a re-run never clobbers
 * copy edited in the CMS. Pass --force to push the definitions in this file
 * over the live rows, which is how a correction here reaches production.
 * Narrow it with --only=<metricKey>[,<metricKey>] to update just one article.
 *
 * --categories writes only help_category and help_order to existing rows and
 * never inserts or touches content, so it is safe to run against copy that
 * has been edited in the CMS. It is how category changes reach production.
 */
async function seed() {
  const force = process.argv.includes('--force');
  const categoriesOnly = process.argv.includes('--categories');
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',')) : null;

  const targets = only ? allArticles.filter((a) => only.has(a.metricKey)) : allArticles;
  if (only && targets.length === 0) {
    console.error(`No articles match --only=${Array.from(only).join(',')}`);
    process.exit(1);
  }

  if (categoriesOnly) {
    await assignCategories(targets);
    process.exit(0);
  }

  console.log(
    `Seeding ${targets.length} help articles${force ? ' (force: updating existing)' : ''}...`,
  );
  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const article of targets) {
    // Check if article with this metricKey already exists
    const [existing] = await db
      .select({ id: articles.id })
      .from(articles)
      .where(eq(articles.metricKey, article.metricKey))
      .limit(1);

    if (existing) {
      if (!force) {
        console.log(
          `  ⏭  Skipping "${article.metricKey}" (already exists, pass --force to update)`,
        );
        skipped++;
        continue;
      }

      await db
        .update(articles)
        .set({
          title: article.title,
          slug: article.slug,
          content: article.content.trim(),
          excerpt: article.excerpt,
          helpCategory: article.helpCategory,
          helpOrder: article.helpOrder,
        })
        .where(eq(articles.id, existing.id));

      console.log(`  ♻️  Updated "${article.title}"`);
      updated++;
      continue;
    }

    await db.insert(articles).values({
      title: article.title,
      slug: article.slug,
      content: article.content.trim(),
      excerpt: article.excerpt,
      category: 'help',
      status: 'published',
      metricKey: article.metricKey,
      helpCategory: article.helpCategory,
      helpOrder: article.helpOrder,
      publishedAt: new Date(),
    });

    console.log(`  ✅ Inserted "${article.title}"`);
    inserted++;
  }

  console.log(`\nDone! Inserted: ${inserted}, Updated: ${updated}, Skipped: ${skipped}`);
  process.exit(0);
}

async function assignCategories(targets: SeedArticle[]) {
  console.log(`Assigning help categories to ${targets.length} articles...`);
  let assigned = 0;
  const missing: string[] = [];

  for (const article of targets) {
    const rows = await db
      .update(articles)
      .set({ helpCategory: article.helpCategory, helpOrder: article.helpOrder })
      .where(eq(articles.metricKey, article.metricKey))
      .returning({ id: articles.id });

    if (rows.length === 0) {
      missing.push(article.metricKey);
      continue;
    }
    console.log(`  🗂  ${article.helpCategory.padEnd(22)} ${article.slug}`);
    assigned++;
  }

  console.log(`\nDone! Assigned: ${assigned}, not in database: ${missing.length}`);
  for (const key of missing) console.log(`    - ${key} (run without --categories to insert it)`);
}

// Only seed when this file is executed directly. Importing it - which the
// drift check does, to read the article definitions - must never touch the
// database. Without this guard, `import ... from './seed-help-articles'`
// silently runs a production seed as a module side effect.
const isDirectRun = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  seed().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
