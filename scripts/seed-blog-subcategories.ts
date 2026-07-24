/**
 * Seed script: inserts the starter blog subcategories (topics) and backfills
 * existing blog posts with a best-effort topic based on their title.
 *
 * Run:  npx tsx scripts/seed-blog-subcategories.ts
 *
 * Idempotent:
 *   - subcategories are inserted only when the slug is absent
 *   - backfill only touches blog posts that are still uncategorized; it never
 *     overwrites an existing assignment
 *
 * Requires the blog_subcategories table + articles.subcategory_id column to
 * exist first (schema is applied in prod via `drizzle-kit push`).
 */

import { db } from '../server/db';
import { articles, blogSubcategories } from '../shared/schemas/articles';
import { and, eq, isNull } from 'drizzle-orm';

interface SeedSubcategory {
  name: string;
  slug: string;
  color: string;
  sortOrder: number;
}

// Starter taxonomy — mirrors the subcategories already used in the Den blog.
const seedSubcategories: SeedSubcategory[] = [
  { name: 'AI Readiness', slug: 'ai-readiness', color: 'violet', sortOrder: 1 },
  { name: 'GEO', slug: 'geo', color: 'cyan', sortOrder: 2 },
  { name: 'AI News', slug: 'ai-news', color: 'amber', sortOrder: 3 },
  { name: 'How-to', slug: 'how-to', color: 'emerald', sortOrder: 4 },
  { name: 'Structured Data', slug: 'structured-data', color: 'blue', sortOrder: 5 },
];

// Conservative title-based mapping. Only assigns a topic when the title clearly
// signals it; otherwise the post stays uncategorized for the author to set.
function topicSlugForTitle(title: string): string | null {
  const t = title.toLowerCase();
  if (t.startsWith('how to ')) return 'how-to';
  if (t.includes('agent readiness') || t.includes('agent-ready')) return 'ai-readiness';
  if (t.includes('generative engine') || /\bgeo\b/.test(t)) return 'geo';
  return null;
}

async function seedTaxonomy(): Promise<Map<string, string>> {
  console.log(`Seeding ${seedSubcategories.length} blog subcategories...`);
  const slugToId = new Map<string, string>();
  let inserted = 0;
  let skipped = 0;

  for (const sub of seedSubcategories) {
    const [existing] = await db
      .select({ id: blogSubcategories.id })
      .from(blogSubcategories)
      .where(eq(blogSubcategories.slug, sub.slug))
      .limit(1);

    if (existing) {
      slugToId.set(sub.slug, existing.id);
      console.log(`  ⏭  Skipping "${sub.slug}" (already exists)`);
      skipped++;
      continue;
    }

    const [created] = await db
      .insert(blogSubcategories)
      .values({ name: sub.name, slug: sub.slug, color: sub.color, sortOrder: sub.sortOrder })
      .returning({ id: blogSubcategories.id });

    slugToId.set(sub.slug, created.id);
    console.log(`  ✅ Inserted "${sub.name}"`);
    inserted++;
  }

  console.log(`Subcategories — inserted: ${inserted}, skipped: ${skipped}`);
  return slugToId;
}

async function backfillArticles(slugToId: Map<string, string>): Promise<void> {
  const uncategorized = await db
    .select({ id: articles.id, title: articles.title })
    .from(articles)
    .where(and(eq(articles.category, 'blog'), isNull(articles.subcategoryId)));

  console.log(`\nBackfilling topics for ${uncategorized.length} uncategorized blog post(s)...`);
  let updated = 0;

  for (const article of uncategorized) {
    const slug = topicSlugForTitle(article.title);
    if (!slug) continue;

    const subcategoryId = slugToId.get(slug);
    if (!subcategoryId) continue;

    await db.update(articles).set({ subcategoryId }).where(eq(articles.id, article.id));
    console.log(`  ✅ "${article.title}" → ${slug}`);
    updated++;
  }

  console.log(`Backfill — updated: ${updated}, left uncategorized: ${uncategorized.length - updated}`);
}

async function seed() {
  const slugToId = await seedTaxonomy();
  await backfillArticles(slugToId);
  console.log('\nDone.');
  process.exit(0);
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
