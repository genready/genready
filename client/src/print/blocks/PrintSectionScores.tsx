/**
 * Per-section score table (grouped by URL path, or by page type when a site
 * has no path with enough pages to group by - see shared/siteGrades.ts).
 * The document resolves that grouping and hands this block plain rows; the
 * block does not need to know which grouping won.
 *
 * Deliberately carries no `print-section-break`: this reads as part of the
 * Summary page, directly under the score card, rather than starting a page
 * of its own. Scores only - the report states numbers and lets the reader
 * judge them, so there is no letter grade here or anywhere else in the PDF.
 */
import { usePrintBranding } from '../branding-context';

interface SectionScoreRow {
  id: string;
  label: string;
  score: number;
  pageCount: number;
}

interface PrintSectionScoresProps {
  sections: SectionScoreRow[];
}

export function PrintSectionScores({ sections }: PrintSectionScoresProps) {
  const branding = usePrintBranding();

  return (
    <section className="print-avoid-break" style={{ padding: '0 40px 40px 40px' }}>
      <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', margin: '32px 0 8px 0' }}>
        Section scores
      </h3>
      <div
        style={{ height: '2px', width: '32px', background: branding.accent, marginBottom: '16px' }}
      />

      {sections.length === 0 ? (
        <p style={{ fontSize: '14px', color: '#64748b' }}>
          No section had enough analysed pages to score separately.
        </p>
      ) : (
        <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: `2px solid ${branding.accent}`, textAlign: 'left' }}>
              <th style={{ padding: '8px 8px 8px 0', color: '#334155', fontWeight: 600 }}>
                Section
              </th>
              <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Pages</th>
              <th style={{ padding: '8px 0 8px 8px', color: '#334155', fontWeight: 600 }}>
                Avg. score
              </th>
            </tr>
          </thead>
          <tbody>
            {sections.map((section) => (
              <tr key={section.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '8px 8px 8px 0', color: '#1e293b' }}>{section.label}</td>
                <td style={{ padding: '8px', color: '#1e293b' }}>{section.pageCount}</td>
                <td style={{ padding: '8px 0 8px 8px', color: '#1e293b', fontWeight: 600 }}>
                  {section.score}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
