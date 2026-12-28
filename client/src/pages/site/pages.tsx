/** Pages: the pages of the scan, lowest score first, and the score of each section. */
import { RankedPagesTable } from '@/components/ranked-pages-table';
import { SectionGrades } from '@/components/section-grades';
import type { SiteAnalysisPageRow } from '@/lib/api-domains';

export function PagesPart({ pages }: { pages: SiteAnalysisPageRow[] | undefined }) {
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
