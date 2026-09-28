/**
 * Reports where published help articles have drifted from their
 * version-controlled definitions.
 *
 * The seed script is the source of truth, but articles can also be edited
 * directly in the CMS. When that happens the two diverge silently: git says
 * one thing, readers see another, and the next `--force` re-seed reverts the
 * CMS edit without warning. This makes that divergence visible.
 *
 * Run against a running server:  npx tsx scripts/help-content-drift.ts
 * Override the target with BASE_URL. Read-only - it never writes anything.
 *
 * Pass --verbose to show where each drifted field first differs.
 *
 * Exit code is 0 by default even when drift is found, because drift is
 * information rather than a failure. Pass --strict to exit 1 instead, which
 * is what you want if this is ever wired into a scheduled check.
 */
import { allArticles } from './seed-data/help-articles';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';
const STRICT = process.argv.includes('--strict');
const VERBOSE = process.argv.includes('--verbose');

interface PublishedArticle {
  title: string;
  slug: string;
  excerpt: string | null;
  content: string;
  metricKey: string | null;
  helpCategory?: string | null;
  helpOrder?: number | null;
}

/** The fields a --force re-seed overwrites. Drift elsewhere is invisible to seeding. */
const COMPARED_FIELDS = [
  'title',
  'slug',
  'excerpt',
  'content',
  'helpCategory',
  'helpOrder',
] as const;

function normalise(value: string | number | null | undefined): string {
  // The seeder writes content.trim(), so compare against the same shape or
  // every article reports as drifted on trailing whitespace alone.
  return String(value ?? '').trim();
}

async function fetchPublished(): Promise<PublishedArticle[]> {
  const res = await fetch(`${BASE_URL}/api/articles?category=help&limit=200`);
  if (!res.ok) {
    throw new Error(
      `GET /api/articles returned ${res.status}. Is the server running at ${BASE_URL}?`,
    );
  }
  const body = (await res.json()) as { articles?: PublishedArticle[] } | PublishedArticle[];
  return Array.isArray(body) ? body : (body.articles ?? []);
}

async function main() {
  const published = await fetchPublished();
  const byMetricKey = new Map(published.filter((a) => a.metricKey).map((a) => [a.metricKey!, a]));

  const drifted: { metricKey: string; fields: string[] }[] = [];
  const verboseNotes: string[] = [];
  const notPublished: string[] = [];

  for (const article of allArticles) {
    const live = byMetricKey.get(article.metricKey);
    if (!live) {
      notPublished.push(article.metricKey);
      continue;
    }

    const fields = COMPARED_FIELDS.filter(
      (field) => normalise(article[field]) !== normalise(live[field]),
    );
    if (fields.length > 0) {
      drifted.push({ metricKey: article.metricKey, fields: [...fields] });
      if (VERBOSE) {
        for (const field of fields) {
          const git = normalise(article[field]);
          const cms = normalise(live[field]);
          let i = 0;
          while (i < Math.min(git.length, cms.length) && git[i] === cms[i]) i++;
          const window = (text: string) =>
            text.slice(Math.max(0, i - 50), i + 90).replace(/\s+/g, ' ');
          verboseNotes.push(
            `\n  ${article.metricKey} / ${field}` +
              `\n    git  ${git.length}B, cms ${cms.length}B, first differs at char ${i}` +
              `\n    git  ...${window(git)}...` +
              `\n    cms  ...${window(cms)}...`,
          );
        }
      }
    }
  }

  // Published from the CMS or the Den without a category: live, but filed
  // under /help's catch-all "More articles" section instead of its topic.
  const uncategorized = published.filter((a) => !a.helpCategory).map((a) => a.slug);

  const seedKeys = new Set(allArticles.map((a) => a.metricKey));
  const untracked = published
    .filter((a) => a.metricKey && !seedKeys.has(a.metricKey))
    .map((a) => a.metricKey!);

  console.log(`\nHelp content drift - ${allArticles.length} tracked articles vs ${BASE_URL}\n`);

  if (drifted.length === 0) {
    console.log('  No drift. Every tracked article matches its published copy.');
  } else {
    console.log(`  DRIFTED (${drifted.length}) - the published copy differs from git:`);
    for (const d of drifted) console.log(`    - ${d.metricKey}  (${d.fields.join(', ')})`);
    console.log(
      '\n    Either the CMS copy is the good one, in which case recapture it into the\n' +
        '    seed definitions, or git is, in which case re-seed just that article:\n' +
        '      npx tsx scripts/seed-help-articles.ts --force --only=<metricKey>\n' +
        '    Do not run a bare --force. It overwrites every article, including CMS\n' +
        '    edits you may want to keep.',
    );
  }

  if (VERBOSE && verboseNotes.length > 0) {
    console.log('\n  Where they differ:');
    for (const note of verboseNotes) console.log(note);
  }

  if (notPublished.length > 0) {
    console.log(`\n  TRACKED BUT NOT PUBLISHED (${notPublished.length}):`);
    for (const key of notPublished) console.log(`    - ${key}`);
    console.log('    A plain re-seed inserts these.');
  }

  if (untracked.length > 0) {
    console.log(`\n  PUBLISHED BUT NOT TRACKED (${untracked.length}) - no git copy, so nothing`);
    console.log('  to roll back to if one is edited badly or lost:');
    for (const key of untracked) console.log(`    - ${key}`);
    console.log(
      '    Note: scripts/seed-missing-help-articles.ts defines articles too. Anything\n' +
        '    listed here may be tracked there rather than being genuinely untracked.',
    );
  }

  if (uncategorized.length > 0) {
    console.log(`\n  PUBLISHED WITHOUT A HELP CATEGORY (${uncategorized.length}) - shown under`);
    console.log('  "More articles" on /help. Set one in the admin editor, or in the seed data:');
    for (const slug of uncategorized) console.log(`    - ${slug}`);
  }

  console.log('');
  if (STRICT && (drifted.length > 0 || untracked.length > 0 || uncategorized.length > 0)) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
