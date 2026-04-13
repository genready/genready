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
  defaultOff?: string[];
  onSubmit: (selectedUrls: string[]) => void;
  submitting?: boolean;
}

type PresetKey = 'everything' | 'homepage' | 'blog' | 'skip-utility';

const PRESETS: Array<{
  key: PresetKey;
  label: string;
  types: string[] | 'all' | 'all-except-utility';
}> = [
  { key: 'everything', label: 'Everything', types: 'all' },
  { key: 'skip-utility', label: 'Skip utility', types: 'all-except-utility' },
  { key: 'homepage', label: 'Homepage & landing', types: ['homepage', 'landing'] },
  { key: 'blog', label: 'Blog only', types: ['blog_post'] },
];

function pathname(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function formatPageType(type: string): string {
  return type.replace(/_/g, ' ');
}

// ----- Tree checkbox helper -----

type NodeState = 'included' | 'excluded-self' | 'excluded-ancestor' | 'partial';

interface PathTreeRowProps {
  node: PathTreeNode;
  depth: number;
  ancestorExcluded: boolean;
  excludedPaths: Set<string>;
  onToggle: (fullPath: string, currentState: NodeState) => void;
}

function TriStateCheckbox({
  state,
  onChange,
}: {
  state: NodeState;
  onChange: () => void;
}) {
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

function PathTreeRow({ node, depth, ancestorExcluded, excludedPaths, onToggle }: PathTreeRowProps) {
  const [expanded, setExpanded] = useState(depth < 1);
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

export function PageTypeCurationTable({
  discovered,
  defaultOff = ['utility'],
  onSubmit,
  submitting,
}: Props) {
  // ---- global filter state ----
  const hasUnchanged = useMemo(
    () => discovered.some((d) => d.unchangedSinceLastRun),
    [discovered],
  );
  const [skipUnchanged, setSkipUnchanged] = useState<boolean>(hasUnchanged);
  const [excludedPaths, setExcludedPaths] = useState<Set<string>>(new Set());
  const [excludedExtCats, setExcludedExtCats] = useState<Set<ExtCategory>>(new Set());

  // ---- page-type group state ----
  const allPageTypes = useMemo(() => {
    const seen = new Set<string>();
    for (const d of discovered) seen.add(d.pageType);
    return Array.from(seen);
  }, [discovered]);

  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const t of allPageTypes) init[t] = !defaultOff.includes(t);
    return init;
  });

  const [manualOn, setManualOn] = useState<Set<string>>(new Set());
  const [manualOff, setManualOff] = useState<Set<string>>(new Set());

  const [expandedTypes, setExpandedTypes] = useState<Set<string>>(new Set());
  const [groupSearch, setGroupSearch] = useState<Record<string, string>>({});
  const [extraUrlsText, setExtraUrlsText] = useState('');

  // ---- derived: filter pipeline ----
  const isHardFiltered = (d: ClassifiedUrl): boolean => {
    if (skipUnchanged && d.unchangedSinceLastRun) return true;
    if (isUrlExcludedByPaths(d.url, excludedPaths)) return true;
    const ext = extractExtCategory(d.url);
    if (ext && excludedExtCats.has(ext)) return true;
    return false;
  };

  const visiblePool = useMemo(
    () => discovered.filter((d) => !isHardFiltered(d)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [discovered, skipUnchanged, excludedPaths, excludedExtCats],
  );

  const grouped = useMemo(() => {
    const map = new Map<string, ClassifiedUrl[]>();
    for (const d of visiblePool) {
      const list = map.get(d.pageType) ?? [];
      list.push(d);
      map.set(d.pageType, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [visiblePool]);

  const isUrlSelected = (url: string, pageType: string): boolean => {
    if (manualOff.has(url)) return false;
    if (manualOn.has(url)) return true;
    return !!enabled[pageType];
  };

  const selectedCount = useMemo(
    () => visiblePool.filter((d) => isUrlSelected(d.url, d.pageType)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visiblePool, enabled, manualOn, manualOff],
  );

  // ---- derived: path tree built from the full discovered list ----
  const pathTree = useMemo(() => buildPathTree(discovered.map((d) => d.url)), [discovered]);

  // ---- derived: extension chip counts ----
  const extChips = useMemo(
    () => detectExtCategories(discovered.map((d) => d.url)),
    [discovered],
  );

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
        // Re-include: drop this node and any descendant entries.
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

  function applyPreset(preset: (typeof PRESETS)[number]) {
    const next: Record<string, boolean> = {};
    for (const t of allPageTypes) {
      if (preset.types === 'all') next[t] = true;
      else if (preset.types === 'all-except-utility') next[t] = t !== 'utility';
      else next[t] = preset.types.includes(t);
    }
    setEnabled(next);
    setManualOn(new Set());
    setManualOff(new Set());
  }

  function toggleGroup(pageType: string) {
    const now = !enabled[pageType];
    setEnabled({ ...enabled, [pageType]: now });
    setManualOn((prev) => {
      const next = new Set(prev);
      for (const d of visiblePool) if (d.pageType === pageType) next.delete(d.url);
      return next;
    });
    setManualOff((prev) => {
      const next = new Set(prev);
      for (const d of visiblePool) if (d.pageType === pageType) next.delete(d.url);
      return next;
    });
  }

  function toggleExpanded(pageType: string) {
    setExpandedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(pageType)) next.delete(pageType);
      else next.add(pageType);
      return next;
    });
  }

  function toggleUrl(url: string, pageType: string) {
    const currentlySelected = isUrlSelected(url, pageType);
    const groupDefault = !!enabled[pageType];
    if (currentlySelected === groupDefault) {
      if (groupDefault) {
        setManualOff((prev) => new Set(prev).add(url));
      } else {
        setManualOn((prev) => new Set(prev).add(url));
      }
    } else {
      if (manualOff.has(url)) {
        setManualOff((prev) => {
          const next = new Set(prev);
          next.delete(url);
          return next;
        });
      }
      if (manualOn.has(url)) {
        setManualOn((prev) => {
          const next = new Set(prev);
          next.delete(url);
          return next;
        });
      }
    }
  }

  function selectAllInGroup(pageType: string, value: boolean) {
    const urls = visiblePool.filter((d) => d.pageType === pageType).map((d) => d.url);
    if (value === !!enabled[pageType]) {
      setManualOn((prev) => {
        const next = new Set(prev);
        urls.forEach((u) => next.delete(u));
        return next;
      });
      setManualOff((prev) => {
        const next = new Set(prev);
        urls.forEach((u) => next.delete(u));
        return next;
      });
    } else if (value) {
      setManualOn((prev) => {
        const next = new Set(prev);
        urls.forEach((u) => next.add(u));
        return next;
      });
      setManualOff((prev) => {
        const next = new Set(prev);
        urls.forEach((u) => next.delete(u));
        return next;
      });
    } else {
      setManualOff((prev) => {
        const next = new Set(prev);
        urls.forEach((u) => next.add(u));
        return next;
      });
      setManualOn((prev) => {
        const next = new Set(prev);
        urls.forEach((u) => next.delete(u));
        return next;
      });
    }
  }

  function handleSubmit() {
    const selectedFromPool = visiblePool
      .filter((d) => isUrlSelected(d.url, d.pageType))
      .map((d) => d.url);
    const merged = Array.from(new Set([...selectedFromPool, ...extraUrls]));
    onSubmit(merged);
  }

  const hardFilteredCount = discovered.length - visiblePool.length;
  const skippedUnchangedCount = discovered.filter((d) => d.unchangedSinceLastRun).length;

  return (
    <div className="space-y-5">
      {hasUnchanged && (
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={skipUnchanged}
            onChange={(e) => setSkipUnchanged(e.target.checked)}
            className="rounded"
          />
          Skip {skippedUnchangedCount} page{skippedUnchangedCount === 1 ? '' : 's'} unchanged since
          last scan
        </label>
      )}

      {/* Quick-select presets */}
      <div>
        <div className="text-sm font-medium text-gray-700 mb-2">Quick select</div>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => applyPreset(preset)}
              className="text-sm px-3 py-1.5 border border-gray-300 rounded-full bg-white hover:border-blue-400 hover:text-blue-600 transition-colors"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Path tree exclusion */}
      {pathTree.children.length > 0 && (
        <div>
          <div className="text-sm font-medium text-gray-700 mb-1">
            Exclude sections of your site
          </div>
          <p className="text-xs text-gray-500 mb-2">
            Uncheck a folder to skip all pages inside it. Expand to drill deeper.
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

      {/* Page-type table with expandable rows */}
      <div className="border border-gray-200 rounded-xl overflow-hidden">
        <div className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 px-4 py-2 bg-gray-50 text-xs font-semibold uppercase tracking-wide text-gray-500">
          <div className="w-5" />
          <div>Page type</div>
          <div>Count</div>
          <div className="w-5" />
        </div>
        <div className="divide-y divide-gray-100">
          {grouped.map(([type, list]) => {
            const isExpanded = expandedTypes.has(type);
            const search = groupSearch[type] ?? '';
            const q = search.trim().toLowerCase();
            const filteredList = q ? list.filter((l) => l.url.toLowerCase().includes(q)) : list;
            const typeSelectedCount = list.filter((l) => isUrlSelected(l.url, type)).length;
            return (
              <div key={type}>
                <div className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 px-4 py-2.5">
                  <input
                    type="checkbox"
                    checked={!!enabled[type]}
                    onChange={() => toggleGroup(type)}
                    className="rounded"
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-gray-800">{formatPageType(type)}</div>
                    <div className="text-xs text-gray-500 truncate">
                      {list
                        .slice(0, 2)
                        .map((l) => pathname(l.url))
                        .join(', ')}
                    </div>
                  </div>
                  <div className="text-sm text-gray-700 whitespace-nowrap">
                    {typeSelectedCount} / {list.length}
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleExpanded(type)}
                    className="text-xs text-blue-600 hover:text-blue-700 whitespace-nowrap"
                  >
                    {isExpanded ? 'Hide' : 'Details'}
                  </button>
                </div>
                {isExpanded && (
                  <div className="px-4 pb-3 bg-gray-50 border-t border-gray-100">
                    <div className="flex items-center gap-3 pt-3 pb-2">
                      <input
                        type="text"
                        value={search}
                        onChange={(e) =>
                          setGroupSearch((prev) => ({ ...prev, [type]: e.target.value }))
                        }
                        placeholder="Search URLs in this group…"
                        className="flex-1 text-sm border border-gray-300 rounded px-3 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={() => selectAllInGroup(type, true)}
                        className="text-xs text-blue-600 hover:text-blue-700 whitespace-nowrap"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => selectAllInGroup(type, false)}
                        className="text-xs text-gray-500 hover:text-gray-700 whitespace-nowrap"
                      >
                        None
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto rounded border border-gray-200 bg-white divide-y divide-gray-100">
                      {filteredList.slice(0, 500).map((item) => {
                        const checked = isUrlSelected(item.url, type);
                        return (
                          <label
                            key={item.url}
                            className="flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-gray-50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleUrl(item.url, type)}
                              className="rounded"
                            />
                            <span
                              className="flex-1 min-w-0 truncate text-gray-700"
                              title={item.url}
                            >
                              {pathname(item.url)}
                            </span>
                            {item.unchangedSinceLastRun && (
                              <span className="text-[10px] uppercase tracking-wide text-gray-400 shrink-0">
                                unchanged
                              </span>
                            )}
                          </label>
                        );
                      })}
                      {filteredList.length > 500 && (
                        <div className="px-3 py-2 text-xs text-gray-500">
                          Showing first 500 of {filteredList.length}. Use search to narrow down.
                        </div>
                      )}
                      {filteredList.length === 0 && (
                        <div className="px-3 py-4 text-sm text-gray-400 text-center">
                          No matches
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {grouped.length === 0 && (
            <div className="px-4 py-6 text-sm text-gray-500 text-center">
              No pages remain after filters. Adjust your exclusions above.
            </div>
          )}
        </div>
      </div>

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
          {selectedCount + extraUrls.length} pages selected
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
