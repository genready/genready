import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClassifiedUrl } from '../lib/api-domains';
import {
  detectExtCategories,
  extractExtCategory,
  buildPathTree,
  computeEffectiveInclusion,
  isUrlIncludedByPaths,
  subtreeHasMixedState,
  EXT_CATEGORY_LABELS,
  type ExtCategory,
  type PathTreeNode,
} from '../lib/url-filter-utils';
import { Button } from '@/components/ui/button';

interface Props {
  discovered: ClassifiedUrl[];
  onSubmit: (selectedUrls: string[]) => void;
  submitting?: boolean;
}

// ----- Tree checkbox helper -----

function TriStateCheckbox({
  included,
  partial,
  onChange,
}: {
  included: boolean;
  partial: boolean;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial;
  }, [partial]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={included || partial}
      onChange={onChange}
      className="rounded"
    />
  );
}

interface PathTreeRowProps {
  node: PathTreeNode;
  depth: number;
  excludedPaths: Set<string>;
  includedPaths: Set<string>;
  onToggle: (fullPath: string) => void;
}

function PathTreeRow({ node, depth, excludedPaths, includedPaths, onToggle }: PathTreeRowProps) {
  // Tree is fully collapsed by default. Users click the chevron to drill in.
  const [expanded, setExpanded] = useState(false);

  const included = computeEffectiveInclusion(node.fullPath, excludedPaths, includedPaths);
  const partial = subtreeHasMixedState(node, excludedPaths, includedPaths, included);
  const hasChildren = node.children.length > 0;

  const textClass = included ? 'text-gray-700' : 'text-red-600 line-through';

  return (
    <div>
      <div
        className="flex items-center gap-2 max-md:gap-0 py-1 max-md:min-h-11 max-md:py-0 text-sm"
        style={{ paddingLeft: `${depth * 16}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="w-4 h-4 max-md:h-11 max-md:w-11 shrink-0 text-gray-400 hover:text-gray-600 flex items-center justify-center"
            aria-label={expanded ? 'Collapse' : 'Expand'}
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="currentColor"
              className={`transition-transform ${expanded ? 'rotate-90' : ''}`}
            >
              <path d="M3 1l4 4-4 4z" />
            </svg>
          </button>
        ) : (
          <span className="w-4 max-md:w-11 shrink-0" />
        )}
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 max-md:min-h-11">
          <TriStateCheckbox
            included={included}
            partial={partial}
            onChange={() => onToggle(node.fullPath)}
          />
          <span
            className={`min-w-0 flex-1 truncate font-mono text-xs ${textClass}`}
            title={node.fullPath}
          >
            /{node.name}
          </span>
        </label>
        <span className="text-xs text-gray-500 shrink-0 max-md:pl-2">{node.subtreeCount}</span>
      </div>
      {hasChildren && expanded && (
        <div>
          {node.children.map((child) => (
            <PathTreeRow
              key={child.fullPath}
              node={child}
              depth={depth + 1}
              excludedPaths={excludedPaths}
              includedPaths={includedPaths}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ----- Main component -----

export function PageTypeCurationTable({ discovered, onSubmit, submitting }: Props) {
  const hasUnchanged = useMemo(() => discovered.some((d) => d.unchangedSinceLastRun), [discovered]);
  const utilityCount = useMemo(
    () => discovered.filter((d) => d.pageType === 'utility').length,
    [discovered],
  );

  const [skipUnchanged, setSkipUnchanged] = useState<boolean>(hasUnchanged);
  const [skipUtility, setSkipUtility] = useState<boolean>(true);
  const [samplePerType, setSamplePerType] = useState<boolean>(false);
  const [excludedPaths, setExcludedPaths] = useState<Set<string>>(new Set());
  const [includedPaths, setIncludedPaths] = useState<Set<string>>(new Set());
  const [excludedExtCats, setExcludedExtCats] = useState<Set<ExtCategory>>(new Set());
  const [extraUrlsText, setExtraUrlsText] = useState('');

  // ---- derived: filter pipeline ----
  // Non-path filters apply uniformly. Path exclusions are tracked separately
  // so the tree can keep rendering nodes the user has unchecked - otherwise
  // excluded folders would disappear the instant they're clicked.
  const isExcludedByNonPathFilters = (d: ClassifiedUrl): boolean => {
    if (skipUnchanged && d.unchangedSinceLastRun) return true;
    if (skipUtility && d.pageType === 'utility') return true;
    const ext = extractExtCategory(d.url);
    if (ext && excludedExtCats.has(ext)) return true;
    return false;
  };

  // Pool used to build the tree - every filter EXCEPT path exclusions.
  // Unchecking a tree node does not remove that branch from this pool, so
  // the tree still displays the node with its unchecked state.
  const treePool = useMemo(
    () => discovered.filter((d) => !isExcludedByNonPathFilters(d)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [discovered, skipUnchanged, skipUtility, excludedExtCats],
  );

  // Pool of URLs that will actually be analyzed - tree pool minus anything
  // the path rules exclude (with include-overrides applied). When
  // `samplePerType` is on we further reduce to one representative URL per
  // page type - enough to see how each type scores without analyzing every
  // single blog post.
  const visiblePool = useMemo(() => {
    const afterPaths = treePool.filter((d) =>
      isUrlIncludedByPaths(d.url, excludedPaths, includedPaths),
    );
    if (!samplePerType) return afterPaths;
    const seen = new Set<string>();
    const out: ClassifiedUrl[] = [];
    for (const d of afterPaths) {
      if (seen.has(d.pageType)) continue;
      seen.add(d.pageType);
      out.push(d);
    }
    return out;
  }, [treePool, excludedPaths, includedPaths, samplePerType]);

  const pathTree = useMemo(() => buildPathTree(treePool.map((d) => d.url)), [treePool]);

  const extChips = useMemo(() => detectExtCategories(discovered.map((d) => d.url)), [discovered]);

  const extraUrls = useMemo(
    () =>
      extraUrlsText
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    [extraUrlsText],
  );

  // ---- handlers ----
  // Toggling a tree node flips its effective inclusion state. Descendant
  // rules are cleared so a click always produces a consistent subtree.
  // If the new state matches what the ancestors already imply, no explicit
  // rule is needed; otherwise we add the minimal rule to this node.
  function handleTreeToggle(fullPath: string) {
    const currentState = computeEffectiveInclusion(fullPath, excludedPaths, includedPaths);
    const targetState = !currentState;

    // Build fresh sets that drop self and all descendant rules.
    const nextExcluded = new Set<string>();
    for (const p of Array.from(excludedPaths)) {
      if (p !== fullPath && !p.startsWith(fullPath + '/')) nextExcluded.add(p);
    }
    const nextIncluded = new Set<string>();
    for (const p of Array.from(includedPaths)) {
      if (p !== fullPath && !p.startsWith(fullPath + '/')) nextIncluded.add(p);
    }

    // What the ancestors alone imply for this path (no self / descendant rules).
    const ancestorDefault = computeEffectiveInclusion(fullPath, nextExcluded, nextIncluded);

    if (targetState !== ancestorDefault) {
      if (targetState) nextIncluded.add(fullPath);
      else nextExcluded.add(fullPath);
    }

    setExcludedPaths(nextExcluded);
    setIncludedPaths(nextIncluded);
  }

  function toggleExtCategory(cat: ExtCategory) {
    setExcludedExtCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }

  function handleSubmit() {
    const selectedFromPool = visiblePool.map((d) => d.url);
    const merged = Array.from(new Set([...selectedFromPool, ...extraUrls]));
    onSubmit(merged);
  }

  const selectedCount = visiblePool.length;
  const hardFilteredCount = discovered.length - visiblePool.length;
  const skippedUnchangedCount = discovered.filter((d) => d.unchangedSinceLastRun).length;

  return (
    <div className="space-y-5">
      {/* Easy-skip toggles */}
      <div className="space-y-2">
        {utilityCount > 0 && (
          <label className="flex items-start gap-2 max-md:py-3 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={skipUtility}
              onChange={(e) => setSkipUtility(e.target.checked)}
              className="rounded mt-0.5"
            />
            <span>
              Skip {utilityCount} utility page{utilityCount === 1 ? '' : 's'}
              <span className="text-xs text-gray-500 block">
                Contact, privacy, terms, cookie policy, and similar low-value pages.
              </span>
            </span>
          </label>
        )}

        {hasUnchanged && (
          <label className="flex items-start gap-2 max-md:py-3 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={skipUnchanged}
              onChange={(e) => setSkipUnchanged(e.target.checked)}
              className="rounded mt-0.5"
            />
            <span>
              Skip {skippedUnchangedCount} page{skippedUnchangedCount === 1 ? '' : 's'} unchanged
              since last scan
            </span>
          </label>
        )}

        <label className="flex items-start gap-2 max-md:py-3 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={samplePerType}
            onChange={(e) => setSamplePerType(e.target.checked)}
            className="rounded mt-0.5"
          />
          <span>
            Sample one page per type
            <span className="text-xs text-gray-500 block">
              Scan only one representative page per page type (blog post, product, docs...) to get a
              quick read on each template. Recommended for large sites.
            </span>
          </span>
        </label>
      </div>

      {/* Path tree exclusion */}
      {pathTree.children.length > 0 && (
        <div>
          <div className="text-sm font-medium text-gray-700 mb-1">
            Exclude sections of your site
          </div>
          <p className="text-xs text-gray-500 mb-2">
            Uncheck a folder to skip all pages inside it. Expand with the chevron to add individual
            pages back in.
          </p>
          <div className="border border-gray-200 rounded-lg bg-white p-2 max-h-80 overflow-y-auto">
            {pathTree.children.map((child) => (
              <PathTreeRow
                key={child.fullPath}
                node={child}
                depth={0}
                excludedPaths={excludedPaths}
                includedPaths={includedPaths}
                onToggle={handleTreeToggle}
              />
            ))}
          </div>
        </div>
      )}

      {/* File-type exclusion checkboxes */}
      {extChips.length > 0 && (
        <div>
          <div className="text-sm font-medium text-gray-700 mb-2">Exclude file types</div>
          <div className="flex flex-wrap gap-4">
            {extChips.map((e) => (
              <label
                key={e.category}
                className="flex items-center gap-2 max-md:min-h-11 text-sm text-gray-700"
              >
                <input
                  type="checkbox"
                  checked={excludedExtCats.has(e.category)}
                  onChange={() => toggleExtCategory(e.category)}
                  className="rounded"
                />
                {EXT_CATEGORY_LABELS[e.category]}{' '}
                <span className="text-xs text-gray-500">({e.count})</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {hardFilteredCount > 0 && (
        <div className="text-xs text-gray-500">
          {hardFilteredCount} URL{hardFilteredCount === 1 ? '' : 's'} hidden by filters
        </div>
      )}

      {/* Manual URL additions - always visible */}
      <div>
        <div className="text-sm font-medium text-gray-700 mb-1">Add more URLs manually</div>
        <p className="text-xs text-gray-500 mb-2">
          One URL per line. Useful when the sitemap is missing pages you care about.
        </p>
        <textarea
          value={extraUrlsText}
          onChange={(e) => setExtraUrlsText(e.target.value)}
          placeholder={'https://example.com/pricing\nhttps://example.com/about'}
          rows={4}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono"
        />
        {extraUrls.length > 0 && (
          <div className="text-xs text-gray-500 mt-1">{extraUrls.length} queued</div>
        )}
      </div>

      {/* Submit bar */}
      <div className="flex justify-between items-center">
        <div className="text-sm text-gray-600">
          {selectedCount + extraUrls.length} page
          {selectedCount + extraUrls.length === 1 ? '' : 's'} selected
        </div>
        <Button
          disabled={submitting || selectedCount + extraUrls.length === 0}
          onClick={handleSubmit}
        >
          {submitting ? 'Starting the scan...' : 'Scan the site'}
        </Button>
      </div>
    </div>
  );
}
