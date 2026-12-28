/** Pages: the pages of the scan, lowest score first, and the score of each section. */
import { LoadError } from '@/components/load-error';
import { RankedPagesTable } from '@/components/ranked-pages-table';
import { SectionGrades } from '@/components/section-grades';
import type { ReadySite } from './use-site';

interface PagesPartProps {
  site: ReadySite;
  /** The shared report: under an h2 of the page, so the headings are h3, and worded for a reader. */
  readOnly?: boolean;
}

export function PagesPart({ site, readOnly = false }: PagesPartProps) {
  const { pages, pagesFailed, reloadPages } = site;
  const Title = readOnly ? 'h3' : 'h2';
  if (pagesFailed) return <LoadError onRetry={reloadPages}>Could not load the pages.</LoadError>;
  if (!pages) return <p className="text-sm text-slate-600">Loading the pages...</p>;
  if (pages.length === 0) {
    return <p className="text-sm text-slate-600">The last site scan has no pages.</p>;
  }
  return (
    <div className="space-y-8">
      <section aria-labelledby="ranked-pages-heading">
        <Title id="ranked-pages-heading" className="mb-3 text-lg font-semibold">
          Lowest scores first
        </Title>
        <RankedPagesTable pages={pages} />
      </section>
      <SectionGrades
        headingAs={Title}
        readOnly={readOnly}
        pages={pages.map(({ url, pageType, report }) => ({
          url,
          pageType,
          overall: report?.finalScores?.overall ?? null,
        }))}
      />
    </div>
  );
}
