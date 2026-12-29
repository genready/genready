import { Fragment } from 'react';
import { API_ENDPOINTS } from '@/lib/api-endpoint-list';
import { selfHost } from '@/lib/self-host';

const METHOD_COLORS: Record<string, string> = {
  GET: 'bg-emerald-100 text-emerald-800',
  POST: 'bg-blue-100 text-blue-800',
  PATCH: 'bg-amber-100 text-amber-800',
  DELETE: 'bg-red-100 text-red-800',
};

export function MethodBadge({ method }: { method: string }) {
  const colors = METHOD_COLORS[method] ?? 'bg-slate-100 text-slate-800';
  return <span className={`px-2.5 py-0.5 rounded-md text-xs font-bold ${colors}`}>{method}</span>;
}

/** A long path breaks after a slash, not inside a word. */
function breakable(path: string) {
  return path.split(/(?<=\/)/).map((part, i) => (
    <Fragment key={i}>
      {part}
      <wbr />
    </Fragment>
  ));
}

/** Every endpoint of the API. `npm run openapi:generate` makes the list from the spec. */
export function ApiEndpointTable() {
  const endpoints = API_ENDPOINTS.filter((endpoint) => !endpoint.cloudOnly || !selfHost());
  return (
    <table className="w-full table-fixed text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-slate-700">
          <th className="w-3/5 py-2 pr-3 font-semibold">Endpoint</th>
          <th className="py-2 font-semibold">What it does</th>
        </tr>
      </thead>
      <tbody>
        {endpoints.map(({ method, path, summary }) => (
          <tr
            key={`${method} ${path}`}
            className="border-b border-slate-100 align-top last:border-0"
          >
            <td className="py-2.5 pr-3">
              <div className="flex flex-col items-start gap-1 sm:flex-row sm:items-baseline sm:gap-2">
                <MethodBadge method={method} />
                <code className="min-w-0 max-w-full break-words font-mono text-slate-900">
                  {breakable(path)}
                </code>
              </div>
            </td>
            <td className="py-2.5 text-slate-600">{summary}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
