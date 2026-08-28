import { sectionGrades } from '@shared/siteGrades';

interface SectionGradesProps {
  pages: Array<{ url: string; overall: number | null; pageType?: string }>;
}

const gradeColor = (grade: string): string => {
  if (grade.startsWith('A')) return 'text-emerald-700';
  if (grade.startsWith('B')) return 'text-lime-700';
  if (grade.startsWith('C')) return 'text-amber-700';
  return 'text-red-700';
};

export function SectionGrades({ pages }: SectionGradesProps) {
  const sections = sectionGrades(pages);
  if (sections.length === 0) return null;

  return (
    <section aria-labelledby="section-grades-heading">
      <h2 id="section-grades-heading" className="text-lg font-semibold mb-3">
        By section
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {sections.map((s) => (
          <div
            key={s.section}
            className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white p-5 sm:p-6"
          >
            <div className="text-sm font-mono text-slate-600 truncate">{s.section}</div>
            <div className={`text-3xl font-bold mt-1 ${gradeColor(s.grade)}`}>{s.grade}</div>
            <div className="text-xs text-slate-400 mt-1">
              {s.pageCount} pages, avg {s.avgOverall}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
