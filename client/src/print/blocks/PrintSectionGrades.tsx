/**
 * Per-section grade table (grouped by URL path, or by page type when a site
 * has no path with enough pages to group by - see shared/siteGrades.ts).
 * The document resolves that grouping and hands this block plain rows; the
 * block does not need to know which grouping won.
 */
import { usePrintBranding } from '../branding-context';

interface SectionGradeRow {
  id: string;
  label: string;
  score: number;
  grade: string;
  pageCount: number;
}

interface PrintSectionGradesProps {
  sections: SectionGradeRow[];
}

export function PrintSectionGrades({ sections }: PrintSectionGradesProps) {
  const branding = usePrintBranding();

  return (
    <section className="print-section-break print-avoid-break" style={{ padding: '40px' }}>
      <h2 style={{ fontSize: '22px', fontWeight: 700, color: '#0f172a', margin: '0 0 8px 0' }}>
        Section grades
      </h2>
      <div
        style={{ height: '3px', width: '48px', background: branding.accent, marginBottom: '24px' }}
      />

      {sections.length === 0 ? (
        <p style={{ fontSize: '14px', color: '#64748b' }}>
          No section had enough analysed pages to grade separately.
        </p>
      ) : (
        <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: `2px solid ${branding.accent}`, textAlign: 'left' }}>
              <th style={{ padding: '8px 8px 8px 0', color: '#334155', fontWeight: 600 }}>
                Section
              </th>
              <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Pages</th>
              <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Avg. score</th>
              <th style={{ padding: '8px 0 8px 8px', color: '#334155', fontWeight: 600 }}>Grade</th>
            </tr>
          </thead>
          <tbody>
            {sections.map((section) => (
              <tr key={section.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '8px 8px 8px 0', color: '#1e293b' }}>{section.label}</td>
                <td style={{ padding: '8px', color: '#1e293b' }}>{section.pageCount}</td>
                <td style={{ padding: '8px', color: '#1e293b' }}>{section.score}</td>
                <td style={{ padding: '8px 0 8px 8px', color: '#1e293b', fontWeight: 600 }}>
                  {section.grade}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
