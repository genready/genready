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
  const grouped = useMemo(() => {
    const map = new Map<string, ClassifiedUrl[]>();
    for (const d of discovered) {
      const list = map.get(d.pageType) ?? [];
      list.push(d);
      map.set(d.pageType, list);
    }
    return Array.from(map.entries());
  }, [discovered]);

  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const [type] of grouped) init[type] = !defaultOff.includes(type);
    return init;
  });

  const selectedCount = grouped
    .filter(([type]) => enabled[type])
    .reduce((sum, [, list]) => sum + list.length, 0);

  return (
    <div>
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
      <div className="flex justify-between items-center">
        <div className="text-sm text-gray-600">{selectedCount} pages selected</div>
        <button
          className="px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          disabled={submitting || selectedCount === 0}
          onClick={() => {
            const urls = grouped
              .filter(([type]) => enabled[type])
              .flatMap(([, list]) => list.map((l) => l.url));
            onSubmit(urls);
          }}
        >
          {submitting ? 'Starting...' : 'Start analysis'}
        </button>
      </div>
    </div>
  );
}
