import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Bug } from 'lucide-react';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { useNumbers } from './use-numbers';

export interface ErrorRow {
  source: 'browser' | 'server';
  automated: boolean;
  kind: string;
  message: string;
  count: number;
  visitors: number;
  path: string;
  stack: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  version: string | null;
}

interface ClientErrors {
  errors: ErrorRow[];
}

const KIND_LABELS: Record<string, string> = {
  render: 'Browser: page crash',
  error: 'Browser: script error',
  unhandledrejection: 'Browser: failed promise',
  hydration: 'Browser: hydration mismatch',
  server: 'Server',
  process: 'Server: not caught by a route',
};

const time = (value: string) => new Date(value).toLocaleString();

function ErrorItem({ row }: { row: ErrorRow }) {
  const details = [
    row.path,
    row.visitors > 0 && `${row.visitors} ${row.visitors === 1 ? 'visitor' : 'visitors'}`,
    `first ${time(row.firstSeenAt)}`,
    `last ${time(row.lastSeenAt)}`,
    row.version && `release ${row.version}`,
  ];
  return (
    <li className="py-2">
      <details>
        <summary className="flex cursor-pointer items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="mr-2 text-xs font-semibold uppercase text-slate-600">
              {KIND_LABELS[row.kind] ?? row.kind}
            </span>
            <span className="break-words text-slate-800">{row.message}</span>
            <span className="block break-words text-xs text-slate-500">
              {details.filter(Boolean).join(' · ')}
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
  );
}

function ErrorList({ rows }: { rows: ErrorRow[] }) {
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {rows.map((row, i) => (
        <ErrorItem key={`${row.source}:${row.kind}:${row.path}:${row.message}:${i}`} row={row} />
      ))}
    </ul>
  );
}

/**
 * The errors of browsers (POST /api/client-errors) and of the server, one row
 * for each type. A "page crash" is the error screen a visitor actually saw.
 */
export function ClientErrorsCard({ period }: { period: Period }) {
  const { data, isLoading, isError } = useNumbers<ClientErrors>(
    withPeriod('/api/admin/analytics/client-errors', period),
  );
  const main = data?.errors.filter((row) => !row.automated) ?? [];
  const bots = data?.errors.filter((row) => row.automated) ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Bug className="h-4 w-4 text-red-600" aria-hidden="true" />
          Errors
        </CardTitle>
        <CardDescription>
          On our server and in visitors' browsers in this period, most frequent first. First, last
          and release count only this period.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the errors.</p>}
        {data && main.length === 0 && (
          <p className="text-sm text-slate-500">None in this period.</p>
        )}
        {main.length > 0 && <ErrorList rows={main} />}
        {bots.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-slate-600">
              Errors in bots and test browsers ({bots.length})
            </summary>
            <ErrorList rows={bots} />
          </details>
        )}
      </CardContent>
    </Card>
  );
}
