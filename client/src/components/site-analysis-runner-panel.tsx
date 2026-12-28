import {
  useSiteAnalysis,
  useCurateSiteAnalysis,
  useCurateSections,
  usePauseSiteAnalysis,
  useResumeSiteAnalysis,
} from '../hooks/use-domains';
import { PageTypeCurationTable } from './page-type-curation-table';
import { SectionCurationTable } from './section-curation-table';
import { RankedPagesTable } from './ranked-pages-table';
import { SiteDiscoveryProgress } from './site-discovery-progress';
import { RescanPanel } from './rescan-panel';
import { Link } from 'wouter';
import { ArrowRight, Pause, Play } from 'lucide-react';
import type { SectionSelectionPayloadEntry } from '../lib/section-curation-utils';
import { sitePath } from '@/lib/app-paths';
import { getSiteAnalysisPageCap } from '@shared/plans';
import { unscannedPagesText } from '@shared/scanResult';

interface Props {
  siteAnalysisId: string;
  // When provided, the "complete" branch is hidden - the parent is expected
  // to render the richer dashboard layout (score card, issues, delta, etc.)
  // and the panel exits cleanly at that point.
  hideWhenComplete?: boolean;
  // Hard per-run page cap for the signed-in user's plan, from
  // getSiteAnalysisPageCap(@shared/plans). Defaults to the free-tier cap so
  // the panel still renders something sane if a caller forgets to pass it.
  planCap?: number;
}

export function SiteAnalysisRunnerPanel({ siteAnalysisId, hideWhenComplete, planCap }: Props) {
  const { data, isLoading } = useSiteAnalysis(siteAnalysisId);
  const { mutate: curate, isPending } = useCurateSiteAnalysis(siteAnalysisId);
  const { mutate: curateSections, isPending: curatingSections } = useCurateSections(siteAnalysisId);
  const { mutate: pauseRun, isPending: pausing } = usePauseSiteAnalysis(siteAnalysisId);
  const { mutate: resumeRun, isPending: resuming } = useResumeSiteAnalysis(siteAnalysisId);

  function handleCurateSections(selections: SectionSelectionPayloadEntry[], extraUrls: string[]) {
    curateSections({ sections: selections, extraUrls });
  }

  if (isLoading || !data) {
    return <div className="py-8 text-sm text-gray-500">Loading site analysis...</div>;
  }

  const { siteAnalysis, pages } = data;

  // A re-scan of the pages behind one issue gets its own view: which issue,
  // which pages, and whether each fix worked. The full-run view listed every
  // page of the site, counted copied pages as progress and offered Pause.
  if (siteAnalysis.kind === 'rescan') {
    return <RescanPanel siteAnalysisId={siteAnalysisId} hideWhenComplete={hideWhenComplete} />;
  }
  // Falls back to the free-tier cap if a caller forgets to pass planCap, so
  // the panel never renders an unbounded-looking submit control.
  const effectivePlanCap = planCap ?? getSiteAnalysisPageCap(undefined);

  if (siteAnalysis.status === 'discovering') {
    return <SiteDiscoveryProgress startedAt={siteAnalysis.createdAt} />;
  }

  if (siteAnalysis.status === 'failed') {
    return (
      <div className="py-6 px-5 border border-red-200 bg-red-50 rounded-xl">
        <div className="text-red-700 font-medium">Analysis failed</div>
        <div className="text-red-600 text-sm mt-1">{siteAnalysis.errorMessage}</div>
      </div>
    );
  }

  if (siteAnalysis.status === 'awaiting_curation') {
    if (siteAnalysis.sections && siteAnalysis.sections.length > 0) {
      return (
        <div>
          <h2 className="text-xl font-semibold mb-2">
            Found {siteAnalysis.sections.length} sections across{' '}
            {siteAnalysis.totalPages.toLocaleString()} pages
          </h2>
          {/* The sampling explanation lives in the table, so the page has one
              paragraph about it instead of three. */}
          <SectionCurationTable
            sections={siteAnalysis.sections}
            planCap={effectivePlanCap}
            submitting={curatingSections}
            onSubmit={handleCurateSections}
          />
        </div>
      );
    }
    if (siteAnalysis.discoveredUrls) {
      // Legacy path for analyses predating sections. Maintained, not shimmed.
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
  }

  if (
    siteAnalysis.status === 'queued' ||
    siteAnalysis.status === 'analyzing' ||
    siteAnalysis.status === 'paused'
  ) {
    const total = Math.max(1, siteAnalysis.totalPages);
    const done = Math.min(siteAnalysis.completedPages, total);
    const ended = Math.min(done + siteAnalysis.failedPages, total);
    const pct = Math.round((ended / total) * 100);
    const isPaused = siteAnalysis.status === 'paused';

    return (
      <div>
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-xl font-semibold">{isPaused ? 'Paused' : 'Analyzing…'}</h2>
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
    const unscanned = unscannedPagesText(siteAnalysis.failedPages);
    return (
      <div>
        <h2 className="text-xl font-semibold mb-1">Analysis complete</h2>
        <div className="text-gray-600 mb-5 text-sm">
          {done} / {total} pages analyzed
          {unscanned && <div>{unscanned}</div>}
        </div>
        {pages.length > 0 && <RankedPagesTable pages={pages} />}
        <div className="mt-6 flex justify-end">
          <Link
            href={sitePath(siteAnalysis.domainId)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            View site report
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  return null;
}
