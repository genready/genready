import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Bug } from 'lucide-react';

export interface ClientErrorRow {
  kind: string;
  message: string;
  count: number;
  visitors: number;
  path: string;
  stack: string | null;
  lastSeenAt: string;
}

interface ClientErrors {
  days: number;
  errors: ClientErrorRow[];
}

const KIND_LABELS: Record<string, string> = {
  render: 'Page crash',
  error: 'Script error',
  unhandledrejection: 'Failed promise',
  hydration: 'Hydration mismatch',
};

export function clientErrorKindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

/**
 * Errors from visitors' browsers (POST /api/client-errors), grouped by
 * message. A "Page crash" is the error screen a visitor actually saw.
 */
export function ClientErrorsCard() {
  const { data, isLoading, isError } = useQuery<ClientErrors>({
    queryKey: ['/api/admin/analytics/client-errors'],
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Bug className="h-4 w-4 text-red-600" aria-hidden="true" />
          Browser errors
        </CardTitle>
        <CardDescription>
          Errors in visitors' browsers from the last {data?.days ?? 7} days, most frequent first
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load browser errors.</p>}
        {data && data.errors.length === 0 && (
          <p className="text-sm text-slate-500">None. No browser has reported an error.</p>
        )}
        {data && data.errors.length > 0 && (
          <ul className="divide-y divide-slate-100 text-sm">
            {data.errors.map((row) => (
              <li key={`${row.kind}:${row.message}`} className="py-2">
                <details>
                  <summary className="flex cursor-pointer items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="mr-2 text-xs font-semibold uppercase text-slate-600">
                        {clientErrorKindLabel(row.kind)}
                      </span>
                      <span className="break-words text-slate-800">{row.message}</span>
                      <span className="block text-xs text-slate-500">
                        {row.path} · {row.visitors} {row.visitors === 1 ? 'visitor' : 'visitors'} ·
                        last {new Date(row.lastSeenAt).toLocaleString()}
                      </span>
                    </span>
                    <Badge variant="secondary">{row.count}×</Badge>
                  </summary>
                  {row.stack && (
                    <pre
                      tabIndex={0}
                      className="mt-2 max-h-48 overflow-auto rounded bg-slate-50 p-2 text-xs text-slate-700"
                    >
                      {row.stack}
                    </pre>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
