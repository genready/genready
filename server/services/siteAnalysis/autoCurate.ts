/**
 * Choosing which pages a site analysis scans, without a human in the loop.
 *
 * The dashboard asks a person which sections to sample and how deep. An agent
 * starting a run through the API has nobody to ask, so this makes the same
 * decision from the discovery snapshot: homepage first, then the sections that
 * cover the most pages, because a template problem found on one of those is a
 * problem on every page sharing it.
 *
 * The selection functions are pure and take the budget as a number. Working
 * out that budget - plan cap, caller's maxPages, credits actually left - is
 * the caller's job, so the policy stays testable without a database.
 */
import type { SectionSnapshot } from '@shared/sections';
import type { ClassifiedUrl, SectionSelection } from '../siteAnalysisService';

export interface AutoCurationConfig {
  mode: 'auto';
  /** Only scan URLs matching one of these. `*` is the wildcard. */
  include?: string[];
  /** Never scan URLs matching one of these. Applied after include. */
  exclude?: string[];
  /** Caller's own ceiling. The plan cap and remaining credits still apply. */
  maxPages?: number;
}

/**
 * Which page types are worth a scan budget first.
 *
 * A homepage is the page most likely to be cited and the one an AI crawler
 * reaches first. Utility pages (privacy, terms, contact) are last: they are
 * rarely cited and their problems are rarely worth an agent's time.
 */
const PAGE_TYPE_RANK: Record<string, number> = {
  homepage: 0,
  landing: 1,
  product: 2,
  documentation: 3,
  blog_post: 4,
  collection: 4,
  informational: 5,
  utility: 6,
};

function rankOf(pageType: string): number {
  return PAGE_TYPE_RANK[pageType] ?? 5;
}

/**
 * A caller's pattern, as a regex. `*` matches any run of characters and
 * everything else is literal, so a pattern can never turn into a hostile
 * expression.
 */
function patternToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i');
}

/** No include patterns means everything is included; exclude always wins. */
export function urlPasses(url: string, config: AutoCurationConfig): boolean {
  const include = config.include ?? [];
  const exclude = config.exclude ?? [];

  if (include.length > 0 && !include.some((p) => patternToRegExp(p).test(url))) return false;
  if (exclude.some((p) => patternToRegExp(p).test(url))) return false;
  return true;
}

/**
 * How deep to sample each section, spending the budget on breadth of impact.
 *
 * Every section that survives filtering gets at least one page, so nothing is
 * invisible; what is left over goes to the biggest sections first, since those
 * are the templates that repeat across the site.
 */
export function planSectionCuration(
  sections: SectionSnapshot[],
  budget: number,
  config: AutoCurationConfig = { mode: 'auto' },
): SectionSelection[] {
  if (budget <= 0) return [];

  const eligible = sections.filter((section) => {
    const urls = section.exampleUrls ?? [];
    // A section with no example URLs cannot be filtered on, so keep it.
    return urls.length === 0 || urls.some((url) => urlPasses(url, config));
  });
  if (eligible.length === 0) return [];

  const ordered = [...eligible].sort((a, b) => {
    const byRank = rankOf(a.pageType) - rankOf(b.pageType);
    if (byRank !== 0) return byRank;
    return (b.totalPages ?? 0) - (a.totalPages ?? 0);
  });

  // One page each first, in priority order, for as far as the budget reaches.
  const sizes = new Map<string, number>();
  let spent = 0;
  for (const section of ordered) {
    if (spent >= budget) break;
    sizes.set(section.signature, 1);
    spent += 1;
  }

  // Then deepen the biggest sections, which is where a template fix pays off
  // across the most pages.
  const started = ordered.filter((s) => sizes.has(s.signature));
  const byExtent = [...started].sort((a, b) => (b.totalPages ?? 0) - (a.totalPages ?? 0));

  let madeProgress = true;
  while (spent < budget && madeProgress) {
    madeProgress = false;
    for (const section of byExtent) {
      if (spent >= budget) break;
      const current = sizes.get(section.signature) ?? 0;
      if (current >= (section.totalPages ?? 0)) continue;
      sizes.set(section.signature, current + 1);
      spent += 1;
      madeProgress = true;
    }
  }

  return ordered
    .filter((section) => (sizes.get(section.signature) ?? 0) > 0)
    .map((section) => ({
      signature: section.signature,
      sampleSize: sizes.get(section.signature) ?? 0,
    }));
}

/**
 * The fallback when discovery produced no sections: pick individual URLs,
 * most citable page types first, discovery order preserved within a type.
 */
export function planFlatCuration(
  urls: ClassifiedUrl[],
  budget: number,
  config: AutoCurationConfig = { mode: 'auto' },
): string[] {
  if (budget <= 0) return [];

  return urls
    .filter((entry) => urlPasses(entry.url, config))
    .map((entry, position) => ({ entry, position }))
    .sort((a, b) => {
      const byRank = rankOf(a.entry.pageType) - rankOf(b.entry.pageType);
      return byRank !== 0 ? byRank : a.position - b.position;
    })
    .slice(0, budget)
    .map(({ entry }) => entry.url);
}
