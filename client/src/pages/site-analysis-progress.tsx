import { useParams, useLocation, useSearch, Link } from 'wouter';
import { useSiteAnalysis, useCurateSiteAnalysis } from '../hooks/use-domains';
import { PageTypeCurationTable } from '../components/page-type-curation-table';
import { RankedPagesTable } from '../components/ranked-pages-table';
import { useDashboardContext } from '@/contexts/dashboard-context';

export default function SiteAnalysisProgressPage() {
  const { id } = useParams<{ id: string }>();
  const { insideDashboard } = useDashboardContext();
  const searchString = useSearch();
  const saId = new URLSearchParams(searchString).get('sa') ?? undefined;
  const { data, isLoading } = useSiteAnalysis(saId);
  const { mutate: curate, isPending } = useCurateSiteAnalysis(saId ?? '');

  if (isLoading || !data) {
    return <div className="max-w-5xl mx-auto p-6 text-gray-500">Loading...</div>;
  }

  const { siteAnalysis, pages } = data;

  return (
    <div className="max-w-5xl mx-auto p-6">
      <div className="mb-4">
        <Link href={insideDashboard ? `/dashboard/domains/${id}` : `/domains/${id}`} className="text-sm text-gray-500 hover:text-gray-700">
          &larr; Domain
        </Link>
      </div>

      {siteAnalysis.status === 'discovering' && (
        <div className="py-16 text-center text-gray-500">
          <div className="text-lg mb-2">Scanning sitemap...</div>
          <div className="text-sm">Discovering pages on your site</div>
        </div>
      )}

      {siteAnalysis.status === 'failed' && (
        <div className="py-8">
          <div className="text-red-600 font-medium">Analysis failed</div>
          <div className="text-red-500 text-sm mt-1">{siteAnalysis.errorMessage}</div>
        </div>
      )}

      {siteAnalysis.status === 'awaiting_curation' && siteAnalysis.discoveredUrls && (
        <div>
          <h1 className="text-2xl font-semibold mb-2">
            Found {siteAnalysis.discoveredUrls.length} pages
          </h1>
          <p className="text-gray-600 mb-6">
            Choose which page types to analyze. Utility pages (contact, privacy, etc.) are excluded
            by default.
          </p>
          <PageTypeCurationTable
            discovered={siteAnalysis.discoveredUrls}
            onSubmit={(urls) => curate(urls)}
            submitting={isPending}
          />
        </div>
      )}

      {(siteAnalysis.status === 'queued' ||
        siteAnalysis.status === 'analyzing' ||
        siteAnalysis.status === 'complete') && (
        <div>
          <h1 className="text-2xl font-semibold mb-2">
            {siteAnalysis.status === 'complete' ? 'Analysis complete' : 'Analyzing...'}
          </h1>
          <div className="text-gray-600 mb-6">
            {siteAnalysis.completedPages} / {siteAnalysis.totalPages} pages completed
            {siteAnalysis.failedPages > 0 && (
              <span className="text-red-500 ml-2">({siteAnalysis.failedPages} failed)</span>
            )}
          </div>
          {pages.length > 0 && <RankedPagesTable pages={pages} />}
        </div>
      )}
    </div>
  );
}
