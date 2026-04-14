import {
  useSiteAnalysis,
  useCurateSiteAnalysis,
  usePauseSiteAnalysis,
  useResumeSiteAnalysis,
} from '../hooks/use-domains';
import { PageTypeCurationTable } from './page-type-curation-table';
import { RankedPagesTable } from './ranked-pages-table';
import { Pause, Play } from 'lucide-react';

interface Props {
  siteAnalysisId: string;
  // When provided, the "complete" branch is hidden - the parent is expected
  // to render the richer dashboard layout (score card, issues, delta, etc.)
  // and the panel exits cleanly at that point.
  hideWhenComplete?: boolean;
}

export function SiteAnalysisRunnerPanel({ siteAnalysisId, hideWhenComplete }: Props) {
  const { data, isLoading } = useSiteAnalysis(siteAnalysisId);
  const { mutate: curate, isPending } = useCurateSiteAnalysis(siteAnalysisId);
  const { mutate: pauseRun, isPending: pausing } = usePauseSiteAnalysis(siteAnalysisId);
  const { mutate: resumeRun, isPending: resuming } = useResumeSiteAnalysis(siteAnalysisId);

  if (isLoading || !data) {
    return <div className="py-8 text-sm text-gray-500">Loading site analysis...</div>;
  }

  const { siteAnalysis, pages } = data;

  if (siteAnalysis.status === 'discovering') {
    return (
      <div className="py-12 text-center text-gray-500 border border-dashed border-gray-300 rounded-2xl bg-white">
        <div className="text-lg font-medium mb-1">Scanning sitemap…</div>
        <div className="text-sm">Discovering pages on your site</div>
      </div>
    );
  }

  if (siteAnalysis.status === 'failed') {
    return (
      <div className="py-6 px-5 border border-red-200 bg-red-50 rounded-2xl">
        <div className="text-red-700 font-medium">Analysis failed</div>
        <div className="text-red-600 text-sm mt-1">{siteAnalysis.errorMessage}</div>
      </div>
    );
  }

  if (siteAnalysis.status === 'awaiting_curation' && siteAnalysis.discoveredUrls) {
    return (
      <div>
        <h2 className="text-xl font-semibold mb-1">
          Found {siteAnalysis.discoveredUrls.length} pages
        </h2>
        <p className="text-gray-600 mb-5 text-sm">
          Choose which pages to analyze. Utility pages (contact, privacy, etc.) are excluded by
          default.
        </p>
        <PageTypeCurationTable
          discovered={siteAnalysis.discoveredUrls}
          onSubmit={(urls) => curate(urls)}
          submitting={isPending}
        />
      </div>
    );
  }

  if (
    siteAnalysis.status === 'queued' ||
    siteAnalysis.status === 'analyzing' ||
    siteAnalysis.status === 'paused'
  ) {
    const total = Math.max(1, siteAnalysis.totalPages);
    const done = Math.min(siteAnalysis.completedPages, total);
    const pct = Math.round((done / total) * 100);
    const isPaused = siteAnalysis.status === 'paused';

    return (
      <div>
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-xl font-semibold">
            {isPaused ? 'Paused' : 'Analyzing…'}
          </h2>
          {isPaused ? (
            <button
              type="button"
              onClick={() => resumeRun()}
              disabled={resuming}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              <Play className="h-4 w-4" />
              {resuming ? 'Resuming…' : 'Resume'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => pauseRun()}
              disabled={pausing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium border border-gray-300 rounded-lg hover:border-gray-400 disabled:opacity-50"
            >
              <Pause className="h-4 w-4" />
              {pausing ? 'Pausing…' : 'Pause'}
            </button>
          )}
        </div>
        <div className="text-gray-600 text-sm">
          {done} / {total} pages completed
          {siteAnalysis.failedPages > 0 && (
            <span className="text-red-500 ml-2">({siteAnalysis.failedPages} failed)</span>
          )}
        </div>
        <div className="mt-2 mb-5">
          <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ease-out ${
                isPaused ? 'bg-amber-500' : 'bg-blue-600'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-1 text-xs text-gray-500">{pct}%</div>
        </div>
        {pages.length > 0 && <RankedPagesTable pages={pages} />}
      </div>
    );
  }

  if (siteAnalysis.status === 'complete' && !hideWhenComplete) {
    const total = siteAnalysis.totalPages;
    const done = Math.min(siteAnalysis.completedPages, total);
    return (
      <div>
        <h2 className="text-xl font-semibold mb-1">Analysis complete</h2>
        <div className="text-gray-600 mb-5 text-sm">
          {done} / {total} pages analyzed
        </div>
        {pages.length > 0 && <RankedPagesTable pages={pages} />}
      </div>
    );
  }

  return null;
}
