import { Fragment, type JSX } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface Domain {
  domain: string;
  count: number;
}

/** A long name breaks after a dot or a hyphen first. */
const breakable = (name: string) =>
  name.split(/(?<=[.-])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));

/** The sites with the most scans of a page, each with its name below its column. */
export function TopDomainsCard({ domains }: { domains: Domain[] }): JSX.Element {
  const max = Math.max(1, ...domains.map(({ count }) => count));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top domains</CardTitle>
        <CardDescription>The sites with the most page scans in this period.</CardDescription>
      </CardHeader>
      <CardContent>
        {domains.length === 0 ? (
          <p className="text-sm text-slate-500">No scan in this period.</p>
        ) : (
          <div
            className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            tabIndex={0}
            role="group"
            aria-label="Top domains"
          >
            <ol className="flex min-w-[54rem] gap-3">
              {domains.map(({ domain, count }) => (
                <li key={domain} className="max-w-32 flex-1 text-center text-xs" title={domain}>
                  <div className="flex h-48 flex-col items-center justify-end border-b border-slate-300">
                    <span className="mb-1 text-sm tabular-nums">{count}</span>
                    <span
                      aria-hidden="true"
                      className="w-6 rounded-t bg-[#257de0]"
                      style={{ height: `${(count / max) * 85}%` }}
                    />
                  </div>
                  <span className="mt-2 block [overflow-wrap:anywhere]">{breakable(domain)}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
