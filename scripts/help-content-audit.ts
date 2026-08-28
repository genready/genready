/**
 * Reports the two help-content gaps the redesign makes visible:
 *
 *   1. Issue metrics with no help article, so no Learn more button renders.
 *   2. Published help articles that do not use the three canonical headings,
 *      so the drawer renders them verbatim instead of sectioned.
 *
 * Run against a running server:  npx tsx scripts/help-content-audit.ts
 * Override the target with BASE_URL. Manual tool - deliberately not in CI,
 * because a missing article is an editorial backlog item, not a build failure.
 */
import { metricHelpContent } from '../client/src/lib/metric-help';
import { splitHelpSections } from '../client/src/lib/help-sections';
import { resolveHelpKey } from '../client/src/lib/help-aliases';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';

/**
 * The fixed metric names shared/fixChecklist.ts can emit.
 *
 * Deliberately hand-maintained: fixChecklist also emits `metric: issue.type`
 * straight from content_insights.pageSummary.topIssues, which is model output,
 * not an enum. This list therefore covers the fixed set only and cannot claim
 * completeness - the script says so in its output rather than implying it.
 */
const FIXED_ISSUE_METRICS = [
  'AI Access Rules',
  'JavaScript Rendering Gap',
  'AI Text',
  'Author Info',
  'Content Repetition',
  'Facts & Details',
  'Filler Words',
  'Firewall',
  'Freshness',
  'HTTPS',
  'Heading Structure',
  'Image Descriptions',
  'Internal Links',
  'Links to Sources',
  'Loading Speed',
  'Meta Tag Restrictions',
  'Page Size',
  'Paywall',
  'Quick Win',
  'Schema Markup',
  'Site Map',
  'Tables and Lists',
  'Topic Focus',
];

/** Synthetic buckets, not metrics. No article should be written for these. */
const SYNTHETIC = new Set(['Quick Win']);

async function main() {
  const res = await fetch(`${BASE_URL}/api/help/keys`);
  if (!res.ok) {
    console.error(
      `Could not reach ${BASE_URL}/api/help/keys (${res.status}). Is the server running?`,
    );
    process.exit(1);
  }
  const { keys: cmsKeys } = (await res.json()) as { keys: string[] };
  const available = new Set([...cmsKeys, ...Object.keys(metricHelpContent)]);

  // A metric is covered if its own key has an article, or if an alias points
  // it at one - which is what the app itself does when rendering Learn more.
  const isCovered = (metric: string) =>
    available.has(metric) || available.has(resolveHelpKey(metric));

  const missing = FIXED_ISSUE_METRICS.filter(
    (metric) => !SYNTHETIC.has(metric) && !isCovered(metric),
  );

  console.log(`\nHelp coverage - ${FIXED_ISSUE_METRICS.length} fixed issue metrics`);
  console.log(`  covered: ${FIXED_ISSUE_METRICS.length - missing.length - SYNTHETIC.size}`);
  console.log(`  synthetic (excluded): ${[...SYNTHETIC].join(', ')}`);
  console.log(`  MISSING (${missing.length}):`);
  for (const metric of missing) console.log(`    - ${metric}`);
  console.log(
    '\n  Note: fixChecklist.ts also emits model-generated metric names from ' +
      'topIssues. Those cannot be enumerated here, so this is a floor, not a total.',
  );

  const unsectioned: string[] = [];
  for (const key of cmsKeys) {
    const articleRes = await fetch(`${BASE_URL}/api/help/${encodeURIComponent(key)}`);
    if (!articleRes.ok) continue;
    const article = (await articleRes.json()) as { content: string };
    const sections = splitHelpSections(article.content);
    if (!sections.whatItMeasures && !sections.whyItMattersForAI && !sections.howToImprove) {
      unsectioned.push(key);
    }
  }

  console.log(`\nCMS articles without a canonical section (${unsectioned.length}):`);
  for (const key of unsectioned) console.log(`  - ${key}`);
  console.log('  These render verbatim in the drawer. Add the three headings to section them.\n');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
