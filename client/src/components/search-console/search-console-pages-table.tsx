/**
 * "Pages with traffic and open issues": the pages Google sent visitors to in
 * the last 28 days, with GenReady's open issues on each. A page links to its
 * latest report, or to the issues of the site when it has no report. When the
 * site has no findings yet, every page with traffic is listed and the issues
 * column is left out.
 */
import { Link } from 'wouter';
import { appReportPath } from '@/lib/app-paths';
import { formatCount, pagePath } from '@/lib/search-console';
import type { SearchConsolePage } from '@shared/searchConsoleTypes';

const linkClass =
  'text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm';

function PageCell({ page, issuesHref }: { page: SearchConsolePage; issuesHref: string }) {
  const path = pagePath(page.url);
  if (page.reportId) {
    return (
      <Link href={appReportPath(page.reportId)} className={linkClass} title={page.url}>
        {path}
      </Link>
    );
  }
  if (page.openIssues > 0) {
    return (
      <Link href={issuesHref} className={linkClass} title={page.url}>
        {path}
      </Link>
    );
  }
  return (
    <span className="text-slate-700" title={page.url}>
      {path}
    </span>
  );
}

export function SearchConsolePagesTable({
  pages,
  issuesHref,
  noFindings,
}: {
  pages: SearchConsolePage[];
  issuesHref: string;
  noFindings: boolean;
}) {
  const title = noFindings ? 'Pages with traffic' : 'Pages with traffic and open issues';
  return (
    <div data-testid="gsc-pages">
      <h3 className="font-semibold text-slate-900">{title}</h3>
      {noFindings && (
        <p className="mt-0.5 text-sm text-slate-500">
          Run a site scan to see the open issues of each page.
        </p>
      )}
      {pages.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">
          No page with traffic has open issues. Nothing to fix here.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-500">
                <th scope="col" className="py-2 pr-4 font-medium">
                  Page
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  Clicks
                </th>
                <th scope="col" className="hidden py-2 pr-4 text-right font-medium sm:table-cell">
                  Impressions
                </th>
                {!noFindings && (
                  <th scope="col" className="py-2 text-right font-medium">
                    Open issues
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {pages.map((p) => (
                <tr key={p.url} className="border-b border-slate-100 last:border-0">
                  <td className="max-w-[11rem] truncate py-2 pr-4 sm:max-w-md">
                    <PageCell page={p} issuesHref={issuesHref} />
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums text-slate-900">
                    {formatCount(p.clicks)}
                  </td>
                  <td className="hidden py-2 pr-4 text-right tabular-nums text-slate-600 sm:table-cell">
                    {formatCount(p.impressions)}
                  </td>
                  {!noFindings && (
                    <td className="py-2 text-right tabular-nums">
                      <span className="inline-flex min-w-[1.75rem] justify-center rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                        {formatCount(p.openIssues)}
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
