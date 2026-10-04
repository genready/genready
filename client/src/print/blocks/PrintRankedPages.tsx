/**
 * The worst-scoring pages, worst first, capped at 50 rows.
 *
 * `total` is the number of analysed (scored) pages before this block's own
 * slice, so the footer can say what got left out - see ruling R5. The
 * document computes it as the length of the array it hands to `pages`,
 * before this block slices it.
 */
import { pageTypeLabel } from '@shared/siteGrades';
import { usePrintBranding } from '../branding-context';

interface RankedPageRow {
  url: string;
  pageType: string;
  score: number;
  primaryIssue: string;
}

interface PrintRankedPagesProps {
  pages: RankedPageRow[];
  total: number;
}

const ROW_CAP = 50;

/**
 * A path with break opportunities after each "/" and "-", so a long URL wraps
 * between words ("/best-ai-" / "meeting-...") instead of mid-word, which
 * word-break: break-all did ("-assistants-in-20" / "26").
 */
function breakable(path: string): React.ReactNode[] {
  // No break straight after the leading "/": it would only strand the slash.
  const parts = path.split(/(?<=.[/-])/);
  return parts.flatMap((part, i) => (i === 0 ? [part] : [<wbr key={i} />, part]));
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return url;
  }
}

export function PrintRankedPages({ pages, total }: PrintRankedPagesProps) {
  const branding = usePrintBranding();
  const ranked = [...pages].sort((a, b) => a.score - b.score).slice(0, ROW_CAP);

  return (
    <section className="print-section-break print-avoid-break" style={{ padding: '40px' }}>
      <h2 style={{ fontSize: '22px', fontWeight: 700, color: '#0f172a', margin: '0 0 8px 0' }}>
        Worst-scoring pages
      </h2>
      <div
        style={{ height: '3px', width: '48px', background: branding.accent, marginBottom: '24px' }}
      />

      {ranked.length === 0 ? (
        <p style={{ fontSize: '14px', color: '#64748b' }}>No scored pages for this run.</p>
      ) : (
        <>
          <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: `2px solid ${branding.accent}`, textAlign: 'left' }}>
                <th style={{ padding: '8px 8px 8px 0', color: '#334155', fontWeight: 600 }}>URL</th>
                <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Page type</th>
                <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Score</th>
                <th style={{ padding: '8px 0 8px 8px', color: '#334155', fontWeight: 600 }}>
                  Primary issue
                </th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((page) => (
                <tr key={page.url} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td
                    style={{ padding: '6px 8px 6px 0', color: '#1e293b', overflowWrap: 'anywhere' }}
                  >
                    {breakable(pathOf(page.url))}
                  </td>
                  <td style={{ padding: '6px 8px', color: '#1e293b' }}>
                    {pageTypeLabel(page.pageType)}
                  </td>
                  <td style={{ padding: '6px 8px', color: '#1e293b', fontWeight: 600 }}>
                    {page.score}
                  </td>
                  <td style={{ padding: '6px 0 6px 8px', color: '#334155' }}>
                    {page.primaryIssue}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {total > ROW_CAP && (
            <p style={{ fontSize: '12px', color: '#64748b', marginTop: '12px' }}>
              {`Showing the ${ROW_CAP} worst of ${total} analysed pages.`}
            </p>
          )}
        </>
      )}
    </section>
  );
}
