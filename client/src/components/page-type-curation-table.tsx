import { useMemo, useState } from 'react';
import type { ClassifiedUrl } from '../lib/api-domains';

interface Props {
  discovered: ClassifiedUrl[];
  defaultOff?: string[];
  onSubmit: (selectedUrls: string[]) => void;
  submitting?: boolean;
}

export function PageTypeCurationTable({
  discovered,
  defaultOff = ['utility'],
  onSubmit,
  submitting,
}: Props) {
  const hasUnchanged = useMemo(() => discovered.some((d) => d.unchangedSinceLastRun), [discovered]);
  const [skipUnchanged, setSkipUnchanged] = useState<boolean>(hasUnchanged);
  const [extraUrlsText, setExtraUrlsText] = useState('');
  const [excludeRegex, setExcludeRegex] = useState('');

  const compiledRegex = useMemo(() => {
    if (!excludeRegex.trim()) return { regex: null as RegExp | null, error: null as string | null };
    try {
      return { regex: new RegExp(excludeRegex, 'i'), error: null };
    } catch (err) {
      return { regex: null, error: (err as Error).message };
    }
  }, [excludeRegex]);

  const effective = useMemo(() => {
    let out = skipUnchanged ? discovered.filter((d) => !d.unchangedSinceLastRun) : discovered;
    if (compiledRegex.regex) {
      const re = compiledRegex.regex;
      out = out.filter((d) => !re.test(d.url));
    }
    return out;
  }, [discovered, skipUnchanged, compiledRegex.regex]);

  const excludedByRegex = useMemo(() => {
    if (!compiledRegex.regex) return 0;
    const re = compiledRegex.regex;
    const pool = skipUnchanged ? discovered.filter((d) => !d.unchangedSinceLastRun) : discovered;
    return pool.filter((d) => re.test(d.url)).length;
  }, [discovered, skipUnchanged, compiledRegex.regex]);

  const grouped = useMemo(() => {
    const map = new Map<string, ClassifiedUrl[]>();
    for (const d of effective) {
      const list = map.get(d.pageType) ?? [];
      list.push(d);
      map.set(d.pageType, list);
    }
    return Array.from(map.entries());
  }, [effective]);

  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const [type] of grouped) init[type] = !defaultOff.includes(type);
    return init;
  });

  const selectedCount = grouped
    .filter(([type]) => enabled[type])
    .reduce((sum, [, list]) => sum + list.length, 0);

  const extraUrls = useMemo(
    () =>
      extraUrlsText
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    [extraUrlsText],
  );

  const skippedCount = discovered.filter((d) => d.unchangedSinceLastRun).length;

  return (
    <div>
      {hasUnchanged && (
        <label className="flex items-center gap-2 mb-4 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={skipUnchanged}
            onChange={(e) => setSkipUnchanged(e.target.checked)}
            className="rounded"
          />
          Skip {skippedCount} page{skippedCount === 1 ? '' : 's'} unchanged since last scan
        </label>
      )}

      <div className="mb-4">
        <label className="block text-sm text-gray-700 mb-1">
          Exclude URLs matching regex
        </label>
        <input
          type="text"
          value={excludeRegex}
          onChange={(e) => setExcludeRegex(e.target.value)}
          placeholder="/tag/|/author/|\\.pdf$"
          className={`w-full text-sm font-mono border rounded px-3 py-2 focus:outline-none focus:ring-2 ${
            compiledRegex.error
              ? 'border-red-300 focus:ring-red-300'
              : 'border-gray-300 focus:ring-blue-300'
          }`}
        />
        {compiledRegex.error ? (
          <div className="mt-1 text-xs text-red-600">Invalid regex: {compiledRegex.error}</div>
        ) : excludedByRegex > 0 ? (
          <div className="mt-1 text-xs text-gray-500">
            Excluding {excludedByRegex} URL{excludedByRegex === 1 ? '' : 's'}
          </div>
        ) : (
          <div className="mt-1 text-xs text-gray-400">
            Case-insensitive. Matches any part of the URL.
          </div>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm mb-4">
          <thead>
            <tr className="text-left border-b border-gray-200">
              <th className="py-2 pr-4 w-12">Include</th>
              <th className="py-2 pr-4 font-medium text-gray-600">Page type</th>
              <th className="py-2 pr-4 font-medium text-gray-600">Count</th>
              <th className="py-2 font-medium text-gray-600">Sample URLs</th>
            </tr>
          </thead>
          <tbody>
            {grouped.map(([type, list]) => (
              <tr key={type} className="border-b border-gray-100">
                <td className="py-2">
                  <input
                    type="checkbox"
                    checked={!!enabled[type]}
                    onChange={(e) => setEnabled({ ...enabled, [type]: e.target.checked })}
                    className="rounded"
                  />
                </td>
                <td className="py-2 pr-4 font-medium">{type.replace('_', ' ')}</td>
                <td className="py-2 pr-4">{list.length}</td>
                <td className="py-2 text-gray-500 truncate max-w-md text-xs">
                  {list
                    .slice(0, 2)
                    .map((l) => {
                      try {
                        return new URL(l.url).pathname;
                      } catch {
                        return l.url;
                      }
                    })
                    .join(', ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="mb-4 border border-dashed border-gray-300 rounded-lg p-3 text-sm">
        <summary className="cursor-pointer text-gray-700 font-medium">
          Add more URLs manually ({extraUrls.length} queued)
        </summary>
        <div className="mt-2">
          <p className="text-xs text-gray-500 mb-2">
            One URL per line. Useful when the sitemap is missing pages you care about.
          </p>
          <textarea
            value={extraUrlsText}
            onChange={(e) => setExtraUrlsText(e.target.value)}
            placeholder="https://example.com/pricing&#10;https://example.com/about"
            rows={4}
            className="w-full border border-gray-300 rounded px-3 py-2 text-sm font-mono"
          />
        </div>
      </details>

      <div className="flex justify-between items-center">
        <div className="text-sm text-gray-600">
          {selectedCount + extraUrls.length} pages selected
        </div>
        <button
          className="px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          disabled={submitting || selectedCount + extraUrls.length === 0}
          onClick={() => {
            const urls = grouped
              .filter(([type]) => enabled[type])
              .flatMap(([, list]) => list.map((l) => l.url));
            const merged = Array.from(new Set([...urls, ...extraUrls]));
            onSubmit(merged);
          }}
        >
          {submitting ? 'Starting...' : 'Start analysis'}
        </button>
      </div>
    </div>
  );
}
