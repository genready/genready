import { useEffect, useId, useRef, useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { DeleteReportDialog } from '@/components/delete-report-dialog';
import { LoadError } from '@/components/load-error';
import { ReportListRow } from '@/components/report-list-row';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { REPORT_LISTS_KEY, type ReportsPage } from '@/lib/my-reports';
import { apiRequest } from '@/lib/queryClient';
import { DATE_GROUP_LABELS, groupReportsByDate } from '@/lib/report-groups';
import type { AnalysisReport } from '@shared/schemas/reports';

const PAGE_SIZE = 20;

function useMyReports(currentId: string | undefined) {
  return useInfiniteQuery({
    // A new report opens with its own key, so the list has it.
    queryKey: [...REPORT_LISTS_KEY, currentId],
    queryFn: async ({ pageParam }) => {
      const res = await apiRequest(`/api/my-reports?limit=${PAGE_SIZE}&offset=${pageParam}`, 'GET');
      return (await res.json()) as ReportsPage;
    },
    initialPageParam: 0,
    getNextPageParam: ({ total }, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.reports.length, 0);
      return loaded < total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
    // A scan that ran on the last visit can be finished now.
    staleTime: 0,
  });
}

interface ReportListProps {
  /** The address of a report: in the app, or the public one for a visitor. */
  hrefOf: (id: string) => string;
  /** The report that is open beside the list. */
  currentId?: string;
}

/** The page scans of this person, or of this visitor: search, share and delete. */
export function ReportList({ hrefOf, currentId }: ReportListProps) {
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [deleting, setDeleting] = useState<AnalysisReport | null>(null);
  const list = useRef<HTMLElement>(null);
  const query = useMyReports(currentId);
  const { data, hasNextPage, isFetching, isFetchingNextPage, isFetchNextPageError, fetchNextPage } =
    query;

  // In the effect: a fast answer can come before a render with isFetching.
  const pageCount = data?.pages.length;

  const words = search.trim().toLowerCase();
  // The server cannot search, so a search loads every page. A failed page stops it.
  // shortcut: one request per 20 reports; move the search to /api/my-reports if histories pass ~500.
  // A new page waits for every other request, because it would stop the refresh after a delete.
  useEffect(() => {
    if (words && hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [words, pageCount, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);

  if (query.isPending) return <Busy>Loading the page scans</Busy>;
  if (!data) {
    return (
      <LoadError onRetry={() => void query.refetch()}>We could not load your page scans.</LoadError>
    );
  }

  const reports = data.pages.flatMap((page) => page.reports);
  if (reports.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center">
        <p className="font-semibold text-slate-900">No page scans yet</p>
        <p className="mt-1 text-sm text-slate-600">The report of each scan stays in this list.</p>
      </div>
    );
  }

  const found = reports.filter(({ url }) => url.toLowerCase().includes(words));
  const searching = words !== '' && hasNextPage && !isFetchNextPageError;

  return (
    <section
      ref={list}
      tabIndex={-1}
      aria-label="Your page scans"
      className="space-y-4 focus:outline-none"
    >
      <div>
        <label htmlFor={searchId} className="sr-only">
          Search your page scans
        </label>
        <Input
          id={searchId}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by address"
          autoComplete="off"
          className="h-11 max-w-sm rounded-lg border-slate-300 bg-white md:h-10"
        />
      </div>

      {groupReportsByDate(found, new Date()).map(({ group, reports: inGroup }) => (
        <div key={group}>
          <h2 className="mb-1.5 text-sm font-semibold text-slate-600">
            {DATE_GROUP_LABELS[group]}
          </h2>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {inGroup.map((report) => (
              <ReportListRow
                key={report.id}
                report={report}
                href={hrefOf(report.id)}
                current={report.id === currentId}
                onDelete={() => setDeleting(report)}
              />
            ))}
          </ul>
        </div>
      ))}

      {searching && <Busy>Searching the older scans</Busy>}
      {words && !hasNextPage && found.length === 0 && (
        <p role="status" className="text-sm text-slate-600">
          No page scan matches "{search.trim()}".
        </p>
      )}
      {isFetchNextPageError && !isFetchingNextPage && (
        <LoadError onRetry={() => void fetchNextPage()}>
          We could not load the older scans.
        </LoadError>
      )}
      {!words && hasNextPage && !isFetchNextPageError && (
        <Button
          variant="outline"
          className="bg-white"
          disabled={isFetching}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage ? 'Loading...' : 'Show more'}
        </Button>
      )}

      <DeleteReportDialog
        report={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => list.current?.focus()}
      />
    </section>
  );
}

function Busy({ children }: { children: string }) {
  return (
    <p role="status" className="flex items-center gap-2 py-4 text-sm text-slate-600">
      <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
      {children}
    </p>
  );
}
