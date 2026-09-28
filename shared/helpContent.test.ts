/**
 * Guards the help center against the two ways it has broken silently:
 *
 *   1. An article with no category. /help used to list hardcoded slugs, so an
 *      article nobody added to the list was live but unreachable from the
 *      index. Categories are now data; this keeps the version-controlled set
 *      fully categorised.
 *   2. A link to a help article that does not exist. The report's help drawer
 *      linked nine Agent Readiness metrics to slugs that were never published,
 *      and every "Read full article" click on them was a 404.
 *
 * The seed definitions are the source of truth for help content (see
 * scripts/help-content-drift.ts, which checks production against them), so a
 * slug is "real" here when it is defined there.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { allArticles } from '../scripts/seed-data/help-articles';
import { metricHelpContent } from '../client/src/lib/metric-help';
import { isHelpCategoryId } from './helpCategories';
import { HELP_SEARCH_ALIASES } from './helpSearch';

const ROOT = join(__dirname, '..');
const seedSlugs = new Set(allArticles.map((a) => a.slug));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('help article definitions', () => {
  it('gives every article a known help category', () => {
    // scripts/ is outside tsc's include, so the SeedArticle type alone does
    // not enforce this in CI. This test does.
    const uncategorised = allArticles
      .filter((a) => !isHelpCategoryId(a.helpCategory))
      .map((a) => `${a.slug} (${String(a.helpCategory)})`);
    expect(uncategorised).toEqual([]);
  });

  it('has unique slugs and metric keys', () => {
    const dupes = (values: string[]) => values.filter((v, i) => values.indexOf(v) !== i);
    expect(dupes(allArticles.map((a) => a.slug))).toEqual([]);
    expect(dupes(allArticles.map((a) => a.metricKey))).toEqual([]);
  });

  it('orders articles unambiguously within each category', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const a of allArticles) {
      const key = `${a.helpCategory}:${a.helpOrder}`;
      const other = seen.get(key);
      if (other) clashes.push(`${a.slug} and ${other} share ${key}`);
      seen.set(key, a.slug);
    }
    expect(clashes).toEqual([]);
  });
});

describe('links into the help center', () => {
  it('points every help drawer "Read full article" link at a defined article', () => {
    const dead = Object.entries(metricHelpContent)
      .filter(([, help]) => help.helpSlug && !seedSlugs.has(help.helpSlug))
      .map(([metric, help]) => `${metric} -> /help/${help.helpSlug}`);
    expect(dead).toEqual([]);
  });

  it('keys every search alias to a defined article', () => {
    const orphaned = Object.keys(HELP_SEARCH_ALIASES).filter((slug) => !seedSlugs.has(slug));
    expect(orphaned).toEqual([]);
  });

  it('points every hardcoded /help/<slug> link in the client at a defined article', () => {
    const dead: string[] = [];
    for (const file of sourceFiles(join(ROOT, 'client', 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/["'`]\/help\/([a-z0-9-]+)["'`#?]/g)) {
        if (!seedSlugs.has(match[1])) dead.push(`${relative(ROOT, file)}: /help/${match[1]}`);
      }
    }
    expect(dead).toEqual([]);
  });
});
