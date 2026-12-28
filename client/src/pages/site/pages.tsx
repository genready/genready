/** Pages: the pages of the scan, lowest score first, and the score of each section. */
import { LoadError } from '@/components/load-error';
import { RankedPagesTable } from '@/components/ranked-pages-table';
import { SectionGrades } from '@/components/section-grades';
import type { ReadySite } from './use-site';

export function PagesPart({ site: { pages, pagesFailed, reloadPages } }: { site: ReadySite }) {
  if (pagesFailed) return <LoadError onRetry={reloadPages}>Could not load the pages.</LoadError>;
  if (!pages) return <p className="text-sm text-slate-600">Loading the pages...</p>;
  if (pages.length === 0) {
    return <p className="text-sm text-slate-600">The last site scan has no pages.</p>;
  }
  return (
    <div className="space-y-8">
      <section aria-labelledby="ranked-pages-heading">
        <h2 id="ranked-pages-heading" className="mb-3 text-lg font-semibold">
          Lowest scores first
        </h2>
        <RankedPagesTable pages={pages} />
      </section>
      <SectionGrades
        pages={pages.map(({ url, pageType, report }) => ({
          url,
          pageType,
          overall: report?.finalScores?.overall ?? null,
        }))}
      />
    </div>
  );
}
