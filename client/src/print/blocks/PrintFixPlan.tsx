/**
 * The prioritised fix plan: one row per action from
 * server/services/fixPlanService.ts, already sorted by severity and impact.
 *
 * The brief guessed `{ impact, affectedPages, instructions }`; the real
 * FixPlanAction fields are `impactTier`, `affectedPageCount`, and `fix` (see
 * task-11-report.md). This block takes the real field names.
 */
import { usePrintBranding } from '../branding-context';

interface FixPlanActionRow {
  id: string;
  title: string;
  impactTier: 'high' | 'medium' | 'low';
  affectedPageCount: number;
  /** A site-level check (llms.txt, an agent standard): it has no page count. */
  siteWide?: boolean;
  fix: string;
}

interface PrintFixPlanProps {
  actions: FixPlanActionRow[];
}

const IMPACT_LABEL: Record<FixPlanActionRow['impactTier'], string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

const IMPACT_COLOR: Record<FixPlanActionRow['impactTier'], string> = {
  high: '#ef4444',
  medium: '#f59e0b',
  low: '#64748b',
};

export function PrintFixPlan({ actions }: PrintFixPlanProps) {
  const branding = usePrintBranding();

  return (
    <section className="print-section-break print-avoid-break" style={{ padding: '40px' }}>
      <h2 style={{ fontSize: '22px', fontWeight: 700, color: '#0f172a', margin: '0 0 8px 0' }}>
        Prioritised fix plan
      </h2>
      <div
        style={{ height: '3px', width: '48px', background: branding.accent, marginBottom: '24px' }}
      />

      {actions.length === 0 ? (
        <p style={{ fontSize: '14px', color: '#64748b' }}>No outstanding actions for this run.</p>
      ) : (
        <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: `2px solid ${branding.accent}`, textAlign: 'left' }}>
              <th style={{ padding: '8px 8px 8px 0', color: '#334155', fontWeight: 600 }}>
                Action
              </th>
              <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Impact</th>
              <th style={{ padding: '8px', color: '#334155', fontWeight: 600 }}>Pages</th>
              <th style={{ padding: '8px 0 8px 8px', color: '#334155', fontWeight: 600 }}>
                How to fix it
              </th>
            </tr>
          </thead>
          <tbody>
            {actions.map((action) => (
              <tr key={action.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                <td style={{ padding: '8px 8px 8px 0', color: '#1e293b', fontWeight: 600 }}>
                  {action.title}
                </td>
                <td
                  style={{
                    padding: '8px',
                    color: IMPACT_COLOR[action.impactTier],
                    fontWeight: 600,
                  }}
                >
                  {IMPACT_LABEL[action.impactTier]}
                </td>
                <td style={{ padding: '8px', color: '#1e293b', whiteSpace: 'nowrap' }}>
                  {action.siteWide && !action.affectedPageCount
                    ? 'Site-wide'
                    : action.affectedPageCount}
                </td>
                <td style={{ padding: '8px 0 8px 8px', color: '#334155' }}>{action.fix}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
