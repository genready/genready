// Pure URL-filter helpers used by the curation table.
// Exposed as a module so they can be unit-tested without React.

export type ExtCategory = 'pdf' | 'image' | 'archive' | 'feed' | 'media' | 'doc';

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'ico', 'avif']);
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'rar', '7z']);
const FEED_EXTS = new Set(['xml', 'rss', 'atom']);
const MEDIA_EXTS = new Set(['mp3', 'mp4', 'wav', 'avi', 'mov', 'webm', 'ogg']);
const DOC_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv']);

export const EXT_CATEGORY_LABELS: Record<ExtCategory, string> = {
  pdf: 'PDFs',
  image: 'Images',
  archive: 'Archives',
  feed: 'Feeds / XML',
  media: 'Audio / video',
  doc: 'Office docs',
};

export function extractExtCategory(urlStr: string): ExtCategory | null {
  try {
    const u = new URL(urlStr);
    const match = u.pathname.match(/\.([a-z0-9]+)$/i);
    if (!match) return null;
    const ext = match[1].toLowerCase();
    if (ext === 'pdf') return 'pdf';
    if (IMAGE_EXTS.has(ext)) return 'image';
    if (ARCHIVE_EXTS.has(ext)) return 'archive';
    if (FEED_EXTS.has(ext)) return 'feed';
    if (MEDIA_EXTS.has(ext)) return 'media';
    if (DOC_EXTS.has(ext)) return 'doc';
    return null;
  } catch {
    return null;
  }
}

export interface ExtCategoryCount {
  category: ExtCategory;
  count: number;
}

export function detectExtCategories(urls: string[]): ExtCategoryCount[] {
  const counts = new Map<ExtCategory, number>();
  for (const url of urls) {
    const cat = extractExtCategory(url);
    if (!cat) continue;
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

// -------------------- Path tree --------------------

export interface PathTreeNode {
  name: string; // e.g. "blog" (empty for the synthetic root)
  fullPath: string; // e.g. "/blog/2026" (empty string for the root)
  directCount: number; // URLs whose full pathname is exactly this node's path
  subtreeCount: number; // URLs anywhere in this subtree
  children: PathTreeNode[];
}

function createNode(name: string, fullPath: string): PathTreeNode {
  return { name, fullPath, directCount: 0, subtreeCount: 0, children: [] };
}

function pathOf(urlStr: string): string | null {
  try {
    return new URL(urlStr).pathname;
  } catch {
    return null;
  }
}

/**
 * Build a path tree from a list of URLs. Children are sorted by subtree size
 * (descending) at each level so the most populated sections surface first.
 * The returned root is a synthetic node whose children are the top-level
 * path segments.
 */
export function buildPathTree(urls: string[]): PathTreeNode {
  const root = createNode('', '');
  for (const url of urls) {
    const path = pathOf(url);
    if (path === null) continue;
    const segments = path.split('/').filter((s) => s.length > 0);
    root.subtreeCount++;
    if (segments.length === 0) {
      root.directCount++;
      continue;
    }
    let node = root;
    for (let i = 0; i < segments.length; i++) {
      const name = segments[i];
      const fullPath = '/' + segments.slice(0, i + 1).join('/');
      let child = node.children.find((c) => c.name === name);
      if (!child) {
        child = createNode(name, fullPath);
        node.children.push(child);
      }
      child.subtreeCount++;
      if (i === segments.length - 1) child.directCount++;
      node = child;
    }
  }
  const sort = (n: PathTreeNode) => {
    n.children.sort((a, b) => b.subtreeCount - a.subtreeCount);
    for (const c of n.children) sort(c);
  };
  sort(root);
  return root;
}

/**
 * Walk the ancestor chain of `path` (root to leaf) and apply inclusion /
 * exclusion rules in order - longer paths override shorter ones. The default
 * state is "included". Returns whether `path` is effectively included.
 *
 * Examples with `excludedPaths = {'/profession'}` and
 * `includedPaths = {'/profession/architect'}`:
 *
 *     /profession                     → excluded
 *     /profession/accountant          → excluded (inherits /profession)
 *     /profession/architect           → included (self-override wins)
 *     /profession/architect/resume    → included (inherits /profession/architect)
 */
export function computeEffectiveInclusion(
  path: string,
  excludedPaths: Set<string>,
  includedPaths: Set<string>,
): boolean {
  if (excludedPaths.size === 0 && includedPaths.size === 0) return true;
  const segments = path.split('/').filter((s) => s.length > 0);
  let included = true;
  for (let i = 1; i <= segments.length; i++) {
    const prefix = '/' + segments.slice(0, i).join('/');
    if (excludedPaths.has(prefix)) included = false;
    else if (includedPaths.has(prefix)) included = true;
  }
  return included;
}

export function isUrlIncludedByPaths(
  urlStr: string,
  excludedPaths: Set<string>,
  includedPaths: Set<string>,
): boolean {
  const path = pathOf(urlStr);
  if (path === null) return true;
  return computeEffectiveInclusion(path, excludedPaths, includedPaths);
}

/**
 * Returns true when any descendant of `node` has an effective inclusion
 * state that differs from `nodeIncluded`. Used to drive the tri-state
 * (indeterminate) checkbox on tree nodes.
 */
export function subtreeHasMixedState(
  node: PathTreeNode,
  excludedPaths: Set<string>,
  includedPaths: Set<string>,
  nodeIncluded: boolean,
): boolean {
  for (const child of node.children) {
    const childIncluded = computeEffectiveInclusion(
      child.fullPath,
      excludedPaths,
      includedPaths,
    );
    if (childIncluded !== nodeIncluded) return true;
    if (subtreeHasMixedState(child, excludedPaths, includedPaths, nodeIncluded)) return true;
  }
  return false;
}
