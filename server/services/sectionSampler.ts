import type { ClassifiedUrl } from './siteAnalysisService';
import type { Section } from './sectionClusterer';

// Sub-linear on purpose. Template issues surface in the first handful of
// pages; 120 samples on a 1,240-post blog costs 10x the LLM spend for
// almost no additional signal.
const SAMPLE_TIERS: Array<{ upTo: number; sample: number }> = [
  { upTo: 3, sample: Number.POSITIVE_INFINITY },
  { upTo: 20, sample: 4 },
  { upTo: 100, sample: 6 },
  { upTo: 500, sample: 9 },
  { upTo: 2000, sample: 12 },
  { upTo: 10000, sample: 15 },
];
const SAMPLE_ABOVE_TOP_TIER = 18;

export function autoSampleSize(sectionSize: number): number {
  if (sectionSize <= 0) return 0;
  for (const tier of SAMPLE_TIERS) {
    if (sectionSize <= tier.upTo) return Math.min(sectionSize, tier.sample);
  }
  return Math.min(sectionSize, SAMPLE_ABOVE_TOP_TIER);
}

/** FNV-1a. Deterministic, so repeat scans pick the same pages and a score
 *  change reflects a real change rather than sampling noise. */
export function slugHash(url: string): number {
  let h = 2166136261;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Reorder a sorted list so that any prefix of length k is spread evenly across
 * the whole range: midpoint first, then the midpoints of each half, and so on.
 * Taking the first 12 of a recency-sorted 1,240-post blog therefore covers the
 * full history instead of the newest 12.
 */
function spread<T>(sorted: T[]): T[] {
  const out: T[] = [];
  const queue: Array<[number, number]> = [[0, sorted.length - 1]];
  while (queue.length > 0) {
    const [lo, hi] = queue.shift()!;
    if (lo > hi) continue;
    const mid = Math.floor((lo + hi) / 2);
    out.push(sorted[mid]);
    queue.push([lo, mid - 1]);
    queue.push([mid + 1, hi]);
  }
  return out;
}

function orderGroup(urls: ClassifiedUrl[]): ClassifiedUrl[] {
  const withLastmod = urls.filter((u) => u.lastmod).length;
  const sorted =
    withLastmod >= urls.length / 2
      ? [...urls].sort(
          (a, b) =>
            (b.lastmod ?? '').localeCompare(a.lastmod ?? '') || slugHash(a.url) - slugHash(b.url),
        )
      : [...urls].sort((a, b) => slugHash(a.url) - slugHash(b.url));
  return spread(sorted);
}

function groupByCategory(urls: ClassifiedUrl[], segmentIndex: number): ClassifiedUrl[][] {
  const groups = new Map<string, ClassifiedUrl[]>();
  for (const u of urls) {
    let key = '';
    try {
      key = new URL(u.url).pathname.split('/').filter(Boolean)[segmentIndex] ?? '';
    } catch {
      key = '';
    }
    const arr = groups.get(key) ?? [];
    arr.push(u);
    groups.set(key, arr);
  }
  return Array.from(groups.values());
}

export function pickSample(section: Section, n: number): ClassifiedUrl[] {
  if (n <= 0) return [];
  if (n >= section.urls.length) return [...section.urls];

  const skeletonSegs = section.skeleton.split('/').filter(Boolean);
  const catIndex = skeletonSegs.indexOf('{category}');
  const groups = catIndex >= 0 ? groupByCategory(section.urls, catIndex) : [section.urls];

  // Stable group order so the result never depends on Map iteration timing.
  const ordered = groups
    .map((g) => orderGroup(g))
    .sort((a, b) => slugHash(a[0].url) - slugHash(b[0].url));

  const out: ClassifiedUrl[] = [];
  const taken = new Array(ordered.length).fill(0);
  let progressed = true;
  while (out.length < n && progressed) {
    progressed = false;
    for (let g = 0; g < ordered.length && out.length < n; g++) {
      if (taken[g] < ordered[g].length) {
        out.push(ordered[g][taken[g]]);
        taken[g]++;
        progressed = true;
      }
    }
  }
  return out;
}

export interface BudgetRequest {
  signature: string;
  totalPages: number;
  requested: number;
  typeWeight: number;
}

export function allocateBudget(
  requests: BudgetRequest[],
  planCap: number,
): { allocated: Map<string, number>; dropped: string[] } {
  const allocated = new Map<string, number>();
  const dropped: string[] = [];
  if (requests.length === 0 || planCap <= 0) return { allocated, dropped };

  let kept = requests;
  if (requests.length > planCap) {
    const ranked = [...requests].sort(
      (a, b) => b.typeWeight * b.totalPages - a.typeWeight * a.totalPages,
    );
    kept = ranked.slice(0, planCap);
    dropped.push(...ranked.slice(planCap).map((r) => r.signature));
  }

  for (const r of kept) allocated.set(r.signature, 1);
  const remaining = planCap - kept.length;

  const extraDemand = kept.map((r) => Math.max(0, Math.min(r.requested, r.totalPages) - 1));
  const totalDemand = extraDemand.reduce((a, b) => a + b, 0);
  if (remaining <= 0 || totalDemand === 0) return { allocated, dropped };

  // Distribute only as much as the sections actually asked for. Without this
  // clamp a generous plan cap inflates every section far past its requested
  // sample - 3 sections wanting 12/15/6 at planCap 200 would get 73/92/33.
  const distributable = Math.min(remaining, totalDemand);
  const exact = extraDemand.map((d) => (d / totalDemand) * distributable);
  const give = exact.map(Math.floor);
  let assigned = give.reduce((a, b) => a + b, 0);

  const order = kept.map((_, i) => i).sort((a, b) => exact[b] - give[b] - (exact[a] - give[a]));

  let progressed = true;
  while (assigned < distributable && progressed) {
    progressed = false;
    for (const i of order) {
      if (assigned >= distributable) break;
      if (give[i] < extraDemand[i]) {
        give[i]++;
        assigned++;
        progressed = true;
      }
    }
  }

  kept.forEach((r, i) => {
    allocated.set(r.signature, Math.min(1 + give[i], r.totalPages));
  });
  return { allocated, dropped };
}
