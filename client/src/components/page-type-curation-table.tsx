import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClassifiedUrl } from '../lib/api-domains';
import {
  detectExtCategories,
  extractExtCategory,
  buildPathTree,
  isUrlExcludedByPaths,
  subtreeHasExcludedDescendant,
  EXT_CATEGORY_LABELS,
  type ExtCategory,
  type PathTreeNode,
} from '../lib/url-filter-utils';

interface Props {
  discovered: ClassifiedUrl[];
  onSubmit: (selectedUrls: string[]) => void;
  submitting?: boolean;
}

// ----- Tree checkbox helper -----

type NodeState = 'included' | 'excluded-self' | 'excluded-ancestor' | 'partial';

function TriStateCheckbox({ state, onChange }: { state: NodeState; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'partial';
  }, [state]);
  const checked = state === 'included' || state === 'partial';
  const disabled = state === 'excluded-ancestor';
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className="rounded"
    />
  );
}

interface PathTreeRowProps {
  node: PathTreeNode;
  depth: number;
  ancestorExcluded: boolean;
  excludedPaths: Set<string>;
  onToggle: (fullPath: string, currentState: NodeState) => void;
}

function PathTreeRow({ node, depth, ancestorExcluded, excludedPaths, onToggle }: PathTreeRowProps) {
  // Tree is fully collapsed by default. Users click the chevron to drill in.
  const [expanded, setExpanded] = useState(false);
  const excludedBySelf = excludedPaths.has(node.fullPath);
  const state: NodeState = ancestorExcluded
    ? 'excluded-ancestor'
    : excludedBySelf
      ? 'excluded-self'
      : subtreeHasExcludedDescendant(node, excludedPaths)
        ? 'partial'
        : 'included';

  const hasChildren = node.children.length > 0;
  const rowIsDisabled = state === 'excluded-ancestor';

  return (
    <div>
      <div
        className="flex items-center gap-2 py-1 text-sm"
        style={{ paddingLeft: `${depth * 16}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="w-4 h-4 text-gray-400 hover:text-gray-600 flex items-center justify-center"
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
          <span className="w-4" />
        )}
        <TriStateCheckbox state={state} onChange={() => onToggle(node.fullPath, state)} />
        <span
          className={`flex-1 min-w-0 truncate font-mono text-xs ${
            rowIsDisabled
              ? 'text-gray-400 line-through'
              : state === 'excluded-self'
                ? 'text-red-600 line-through'
                : 'text-gray-700'
          }`}
          title={node.fullPath}
        >
          /{node.name}
        </span>
        <span className="text-xs text-gray-500 shrink-0">{node.subtreeCount}</span>
      </div>
      {hasChildren && expanded && (
        <div>
          {node.children.map((child) => (
            <PathTreeRow
              key={child.fullPath}
              node={child}
              depth={depth + 1}
              ancestorExcluded={ancestorExcluded || excludedBySelf}
              excludedPaths={excludedPaths}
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
  const [excludedPaths, setExcludedPaths] = useState<Set<string>>(new Set());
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
  // caught by an excluded path.
  const visiblePool = useMemo(
    () => treePool.filter((d) => !isUrlExcludedByPaths(d.url, excludedPaths)),
    [treePool, excludedPaths],
  );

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
  function handleTreeToggle(fullPath: string, currentState: NodeState) {
    setExcludedPaths((prev) => {
      const next = new Set(prev);
      if (currentState === 'included') {
        next.add(fullPath);
      } else if (currentState === 'excluded-self') {
        next.delete(fullPath);
      } else if (currentState === 'partial') {
        for (const p of Array.from(next)) {
          if (p === fullPath || p.startsWith(fullPath + '/')) next.delete(p);
        }
      }
      return next;
    });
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
          <label className="flex items-start gap-2 text-sm text-gray-700">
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
          <label className="flex items-start gap-2 text-sm text-gray-700">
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
      </div>

      {/* Path tree exclusion */}
      {pathTree.children.length > 0 && (
        <div>
          <div className="text-sm font-medium text-gray-700 mb-1">
            Exclude sections of your site
          </div>
          <p className="text-xs text-gray-500 mb-2">
            Uncheck a folder to skip all pages inside it. Expand with the chevron to drill deeper.
          </p>
          <div className="border border-gray-200 rounded-lg bg-white p-2 max-h-80 overflow-y-auto">
            {pathTree.children.map((child) => (
              <PathTreeRow
                key={child.fullPath}
                node={child}
                depth={0}
                ancestorExcluded={false}
                excludedPaths={excludedPaths}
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
              <label key={e.category} className="flex items-center gap-2 text-sm text-gray-700">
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
        <button
          className="px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          disabled={submitting || selectedCount + extraUrls.length === 0}
          onClick={handleSubmit}
        >
          {submitting ? 'Starting...' : 'Start analysis'}
        </button>
      </div>
    </div>
  );
}
