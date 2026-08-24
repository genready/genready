import type { ClassifiedUrl } from './siteAnalysisService';

// --- Tunables -------------------------------------------------------------
// A segment position becomes {slug} when it has at least this many distinct
// values AND they make up at least SLUG_CARDINALITY_RATIO of the URLs beneath
// the prefix. Two distinct values across 88 URLs is a taxonomy (/docs/api vs
// /docs/guides), not a slug, and must stay split.
export const MIN_DISTINCT_FOR_SLUG = 5;
export const SLUG_CARDINALITY_RATIO = 0.3;

// Cardinality alone over-splits a shop: 20 categories x 200 products gives a
// ratio of 0.005, so all 20 stay literal and the user sees 20 sections. When
// this many sibling literals lead to identical downstream skeletons, collapse
// the position. Lowering it merges /docs/api with /docs/guides, which fail
// differently and must stay apart. Raising it brings the 20-section shop back.
// This is the single most consequential number in the feature.
export const SIBLING_COLLAPSE_THRESHOLD = 5;

export const MIN_SECTION_SIZE = 3;
export const MAX_SECTIONS = 40;

export interface Section {
  signature: string;
  skeleton: string;
  label: string;
  pageType: string;
  urls: ClassifiedUrl[];
}

const LANG_CODE_RE = /^[a-z]{2}(-[A-Za-z0-9]{2,4})?$/;
const YEAR_RE = /^(19|20)\d{2}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INT_RE = /^\d+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_RE = /^[0-9a-f]{12,}$/i;

export function pathSegments(url: string): string[] {
  try {
    const segs = new URL(url).pathname.split('/').filter(Boolean);
    // Mirrors the locale handling in pageTypeDetector.urlShape: only treat a
    // leading 2-letter segment as a locale when another segment follows.
    if (segs.length >= 2 && LANG_CODE_RE.test(segs[0])) segs.shift();
    return segs;
  } catch {
    return [];
  }
}

// Order matters: a year matches INT_RE too, and must win.
export function knownVariable(segment: string): string | null {
  if (YEAR_RE.test(segment)) return '{year}';
  if (ISO_DATE_RE.test(segment)) return '{date}';
  if (UUID_RE.test(segment)) return '{uuid}';
  if (INT_RE.test(segment)) return '{id}';
  if (HEX_RE.test(segment)) return '{id}';
  return null;
}

interface TrieNode {
  count: number;
  children: Map<string, TrieNode>;
}

function emptyNode(): TrieNode {
  return { count: 0, children: new Map() };
}

function buildTrie(all: string[][]): TrieNode {
  const root = emptyNode();
  for (const segs of all) {
    let node = root;
    node.count++;
    for (const s of segs) {
      let child = node.children.get(s);
      if (!child) {
        child = emptyNode();
        node.children.set(s, child);
      }
      child.count++;
      node = child;
    }
  }
  return root;
}

function buildSkeleton(segments: string[], root: TrieNode): string {
  const out: string[] = [];
  let node = root;
  for (const seg of segments) {
    const known = knownVariable(seg);
    if (known) {
      out.push(known);
    } else {
      const M = node.count;
      const D = node.children.size;
      const isSlug = D >= MIN_DISTINCT_FOR_SLUG && M > 0 && D / M >= SLUG_CARDINALITY_RATIO;
      out.push(isSlug ? '{slug}' : seg);
    }
    node = node.children.get(seg) ?? emptyNode();
  }
  return '/' + out.join('/');
}

function segsOf(skeleton: string): string[] {
  return skeleton.split('/').filter(Boolean);
}

/**
 * Replace a segment position with a placeholder when enough sibling literals
 * at that position lead to identical downstream skeletons under the same page
 * type. Collapsing the final position yields {slug} (a leaf, e.g. /about,
 * /pricing); collapsing an interior position yields {category} (a taxonomy
 * level, e.g. /shop/mens/...).
 */
export function collapseSiblings(skeletons: string[], pageTypes: string[]): string[] {
  let current = [...skeletons];
  const maxDepth = current.reduce((m, s) => Math.max(m, segsOf(s).length), 0);

  for (let i = 0; i < maxDepth; i++) {
    const keyOf = (segs: string[], idx: number) =>
      [pageTypes[idx], segs.slice(0, i).join('/'), segs.slice(i + 1).join('/')].join('|');

    const groups = new Map<string, Set<string>>();
    current.forEach((sk, idx) => {
      const segs = segsOf(sk);
      if (i >= segs.length) return;
      if (segs[i].startsWith('{')) return;
      const key = keyOf(segs, idx);
      const set = groups.get(key) ?? new Set<string>();
      set.add(segs[i]);
      groups.set(key, set);
    });

    const collapsible = new Set(
      Array.from(groups.entries())
        .filter(([, vals]) => vals.size >= SIBLING_COLLAPSE_THRESHOLD)
        .map(([key]) => key),
    );
    if (collapsible.size === 0) continue;

    current = current.map((sk, idx) => {
      const segs = segsOf(sk);
      if (i >= segs.length) return sk;
      if (segs[i].startsWith('{')) return sk;
      if (!collapsible.has(keyOf(segs, idx))) return sk;
      segs[i] = i === segs.length - 1 ? '{slug}' : '{category}';
      return '/' + segs.join('/');
    });
  }
  return current;
}

const PAGE_TYPE_LABELS: Record<string, string> = {
  homepage: 'Homepage',
  blog_post: 'Blog posts',
  product: 'Products',
  landing: 'Landing pages',
  documentation: 'Documentation',
  informational: 'Top-level pages',
  utility: 'Utility pages',
};

const ACRONYMS = new Set(['api', 'seo', 'faq', 'ui', 'ux', 'ai']);

function titleCase(s: string): string {
  if (ACRONYMS.has(s.toLowerCase())) return s.toUpperCase();
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' ');
}

export function sectionLabel(pageType: string, skeleton: string): string {
  const base = PAGE_TYPE_LABELS[pageType] ?? 'Pages';
  if (skeleton === '/') return 'Homepage';
  const literals = segsOf(skeleton).filter((s) => !s.startsWith('{'));
  if (literals.length <= 1) return base;
  return `${base} - ${titleCase(literals[literals.length - 1])}`;
}

export function clusterSections(urls: ClassifiedUrl[]): Section[] {
  if (urls.length === 0) return [];

  const segmented = urls.map((entry) => ({ entry, segments: pathSegments(entry.url) }));
  const trie = buildTrie(segmented.map((s) => s.segments));
  const rawSkeletons = segmented.map((s) => buildSkeleton(s.segments, trie));
  const pageTypes = segmented.map((s) => s.entry.pageType);
  const skeletons = collapseSiblings(rawSkeletons, pageTypes);

  const byKey = new Map<string, Section>();
  segmented.forEach((s, i) => {
    const signature = `${pageTypes[i]}:${skeletons[i]}`;
    const existing = byKey.get(signature);
    if (existing) {
      existing.urls.push(s.entry);
      return;
    }
    byKey.set(signature, {
      signature,
      skeleton: skeletons[i],
      label: sectionLabel(pageTypes[i], skeletons[i]),
      pageType: pageTypes[i],
      urls: [s.entry],
    });
  });

  const sections = clampSections(Array.from(byKey.values()));
  disambiguateCollidingLabels(sections);
  return sections;
}

/**
 * `sectionLabel` derives a label purely from (pageType, skeleton), so two
 * different single-literal skeletons under the same page type - e.g.
 * /blog/{slug} and /news/{slug}, both "blog_post" - render the identical
 * label "Blog posts". That is the spec's own motivating section collision
 * (two page templates that fail differently, shown as one row), reintroduced
 * one layer up at labelling, and it also produces duplicate aria-labels on
 * the curation table's checkboxes.
 *
 * Detecting the collision requires seeing every section at once, which
 * `sectionLabel` alone cannot: this runs as a pass over the finished cluster
 * and mutates labels in place. Within a colliding group, the largest section
 * keeps the plain label (ties broken by skeleton for determinism) and every
 * other member gets its own last literal appended, so the set of labels
 * becomes unique. A section with no literal segment at all (fully dynamic,
 * e.g. a lone `/{id}`) cannot be distinguished this way and is left as-is.
 */
function disambiguateCollidingLabels(sections: Section[]): void {
  const groups = new Map<string, Section[]>();
  for (const s of sections) {
    const group = groups.get(s.label) ?? [];
    group.push(s);
    groups.set(s.label, group);
  }

  for (const group of Array.from(groups.values())) {
    if (group.length <= 1) continue;

    const disambiguable = group.filter((s) =>
      segsOf(s.skeleton).some((seg) => !seg.startsWith('{')),
    );
    if (disambiguable.length <= 1) continue;

    const sorted = [...disambiguable].sort(
      (a, b) => b.urls.length - a.urls.length || a.skeleton.localeCompare(b.skeleton),
    );
    for (const s of sorted.slice(1)) {
      const base = PAGE_TYPE_LABELS[s.pageType] ?? 'Pages';
      const literals = segsOf(s.skeleton).filter((seg) => !seg.startsWith('{'));
      s.label = `${base} - ${titleCase(literals[literals.length - 1])}`;
    }
  }
}

/**
 * Fold sections below MIN_SECTION_SIZE into a per-page-type Other bucket, then
 * enforce MAX_SECTIONS by merging the smallest remaining sections the same way.
 * Keeps the curation table readable without ever dropping a URL.
 */
function clampSections(sections: Section[]): Section[] {
  const keep: Section[] = [];
  const overflow: Section[] = [];
  for (const s of sections) {
    // The homepage is a single page by construction and would always fall
    // below MIN_SECTION_SIZE, but it carries the highest PAGE_TYPE_WEIGHTS
    // (3.0) and is the page every customer cares about most. Folding
    // it into "Other homepage" buries it under the __other__ skeleton and
    // makes it easy to untick without realizing what was deselected.
    const belowMin = s.urls.length < MIN_SECTION_SIZE && s.pageType !== 'homepage';
    (belowMin ? overflow : keep).push(s);
  }

  // If every section is below MIN_SECTION_SIZE, there is no larger section to
  // declutter against - folding everything into "Other" would just relabel
  // the site's only structure without saving the reader anything. Keep the
  // real sections in that case; MAX_SECTIONS below still applies.
  if (keep.length === 0) {
    keep.push(...overflow);
    overflow.length = 0;
  }

  keep.sort((a, b) => b.urls.length - a.urls.length);
  while (keep.length + countOtherBuckets(overflow) > MAX_SECTIONS && keep.length > 0) {
    overflow.push(keep.pop()!);
  }

  const others = new Map<string, Section>();
  for (const s of overflow) {
    const signature = `${s.pageType}:__other__`;
    const existing = others.get(signature);
    if (existing) {
      existing.urls.push(...s.urls);
      continue;
    }
    others.set(signature, {
      signature,
      skeleton: '__other__',
      label: `Other ${(PAGE_TYPE_LABELS[s.pageType] ?? 'pages').toLowerCase()}`,
      pageType: s.pageType,
      urls: [...s.urls],
    });
  }

  return [...keep, ...Array.from(others.values())].sort((a, b) => b.urls.length - a.urls.length);
}

function countOtherBuckets(overflow: Section[]): number {
  return new Set(overflow.map((s) => s.pageType)).size;
}
