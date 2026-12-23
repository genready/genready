/**
 * The pieces that the parts of a site of the client report share: the part
 * heading, the sub heading and the table, with the styles of the site report
 * blocks (client/src/print/blocks). Inline styles only: the print page has no
 * Tailwind guarantee.
 */
import type { ReactNode } from 'react';
import { usePrintBranding } from '@/print/branding-context';

export const TH = { padding: '8px', color: '#334155', fontWeight: 600 } as const;
export const TD = { padding: '8px', color: '#1e293b', verticalAlign: 'top' } as const;
export const ROW = {
  borderBottom: '1px solid #e2e8f0',
  breakInside: 'avoid',
  pageBreakInside: 'avoid',
} as const;
export const MUTED = { fontSize: '12px', color: '#64748b' } as const;
export const EMPTY = { fontSize: '14px', color: '#64748b', margin: '0 0 8px 0' } as const;

export function Part({
  title,
  children,
  keepTogether = false,
}: {
  title: string;
  children: ReactNode;
  /** A short part stays on one page: it moves to the next page whole when it does not fit. */
  keepTogether?: boolean;
}) {
  const { accent } = usePrintBranding();
  return (
    // A part may break across pages: a site with many places and fixes is longer than a
    // page. The heading stays with its table, and a table row never splits.
    <div
      style={{
        marginTop: '28px',
        ...(keepTogether ? { breakInside: 'avoid', pageBreakInside: 'avoid' } : {}),
      }}
    >
      <div style={{ breakAfter: 'avoid', pageBreakAfter: 'avoid', marginBottom: '16px' }}>
        <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', margin: '0 0 8px 0' }}>
          {title}
        </h3>
        <div style={{ height: '2px', width: '32px', background: accent }} />
      </div>
      {children}
    </div>
  );
}

export function SubHeading({ children }: { children: string }) {
  return (
    <h4
      style={{
        fontSize: '14px',
        fontWeight: 700,
        color: '#334155',
        margin: '20px 0 8px 0',
        breakAfter: 'avoid',
        pageBreakAfter: 'avoid',
      }}
    >
      {children}
    </h4>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  const { accent } = usePrintBranding();
  return (
    <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
      <thead>
        <tr style={{ borderBottom: `2px solid ${accent}`, textAlign: 'left' }}>
          {head.map((h, i) => (
            <th key={h} style={{ ...TH, paddingLeft: i === 0 ? 0 : 8 }}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}
