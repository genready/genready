import { groupedSectionGrades, sectionLabel, type SectionGroupingMode } from '@shared/siteGrades';
import { CircularProgress } from '@/components/ui/circular-progress';

interface SectionGradesProps {
  pages: Array<{ url: string; overall: number | null; pageType?: string }>;
  /** h3 where the page already has an h2 for the part. */
  headingAs?: 'h2' | 'h3';
  /** A reader of a shared report: the site is not theirs. */
  readOnly?: boolean;
}

/**
 * The grouping is not always by page type. It buckets by the first URL path
 * segment when those buckets are big enough, and only falls back to page type
 * when they are not, so the heading follows whichever key actually won rather
 * than asserting one of them.
 */
const HEADINGS: Record<SectionGroupingMode, { title: string; hint: string }> = {
  pageType: { title: 'By page type', hint: 'Average score for each kind of page' },
  path: { title: 'By site section', hint: 'Average score for each part of your site' },
};

/** Page-type keys arrive as stored snake_case; show them as words. */
const prettyLabel = sectionLabel;

export function SectionGrades({ pages, headingAs: Title = 'h2', readOnly }: SectionGradesProps) {
  const { mode, sections } = groupedSectionGrades(pages);
  if (sections.length === 0) return null;

  const heading = HEADINGS[mode];

  return (
    <section aria-labelledby="section-grades-heading">
      <Title id="section-grades-heading" className="text-lg font-semibold">
        {heading.title}
      </Title>
      {/* slate-600 on white is 7.6:1 - the slate-400 this replaced was 2.8:1
          and failed WCAG AA for normal text. */}
      <p className="text-sm text-slate-600 mb-3">
        {readOnly ? heading.hint.replace('your site', 'this site') : heading.hint}
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {sections.map((s) => (
          <div
            key={s.section}
            className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6 flex flex-col items-center text-center"
          >
            <div
              className={`text-sm text-slate-700 truncate w-full ${
                mode === 'path' ? 'font-mono' : 'font-medium'
              }`}
              title={s.section}
            >
              {prettyLabel(s.section, mode)}
            </div>
            <div className="mt-3">
              <CircularProgress value={s.avgOverall} label="" size="sm" showLabel={false} />
            </div>
            <div className="text-xs text-slate-600 mt-3">
              {s.pageCount} {s.pageCount === 1 ? 'page' : 'pages'}, avg {s.avgOverall}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
