/**
 * One site of the client report, on its own page: AI visibility per engine,
 * the places and plans of the latest week, then the fixes. A site with no
 * tracking prints the fixes only, with one line that says so. Table and
 * heading styles follow the site report blocks (client/src/print/blocks).
 */
import type { ReactNode } from 'react';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import type { ClientReportSite, PeriodShare } from '@shared/ee/clientReport';
import { COPY, ENGINE_LABELS, formatPct, formatRange, urlLabel } from '@/lib/ai-visibility';
import { usePrintBranding } from '@/print/branding-context';
import { changeText, proveShareText, proveText, shortDay, STATUS_TEXT } from '../report-text';

const TH = { padding: '8px', color: '#334155', fontWeight: 600 } as const;
const TD = { padding: '8px', color: '#1e293b', verticalAlign: 'top' } as const;
const ROW = {
  borderBottom: '1px solid #e2e8f0',
  breakInside: 'avoid',
  pageBreakInside: 'avoid',
} as const;
const MUTED = { fontSize: '12px', color: '#64748b' } as const;
const EMPTY = { fontSize: '14px', color: '#64748b', margin: '0 0 8px 0' } as const;

function Part({ title, children }: { title: string; children: ReactNode }) {
  const { accent } = usePrintBranding();
  return (
    // A part may break across pages: a site with many places and fixes is longer than a
    // page. The heading stays with its table, and a table row never splits.
    <div style={{ marginTop: '32px' }}>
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

function SubHeading({ children }: { children: string }) {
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

function Table({ head, children }: { head: string[]; children: ReactNode }) {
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

function Share({ share }: { share: PeriodShare }) {
  if (share.mentionedPct === null)
    return <span style={{ color: '#64748b' }}>{COPY.noAnswers}</span>;
  const range = formatRange(share);
  return (
    <>
      <span style={{ fontWeight: 600 }}>{formatPct(share.mentionedPct)}</span>
      {range && <div style={MUTED}>{`Range ${range}`}</div>}
    </>
  );
}

function Visibility({ visibility }: { visibility: NonNullable<ClientReportSite['visibility']> }) {
  const { current, previous } = visibility;
  return (
    <Table head={['', 'This period', 'Period before', 'Change']}>
      <tr style={ROW}>
        <td style={{ ...TD, paddingLeft: 0, fontWeight: 700 }}>All engines</td>
        <td style={TD}>
          <Share share={current} />
        </td>
        <td style={TD}>
          <Share share={previous} />
        </td>
        <td style={{ ...TD, fontWeight: 600 }}>
          {changeText(current.mentionedPct, previous.mentionedPct)}
        </td>
      </tr>
      {current.engines.map(({ engine, mentionedPct }) => {
        const before = previous.engines.find((e) => e.engine === engine)?.mentionedPct ?? null;
        return (
          <tr key={engine} style={ROW}>
            <td style={{ ...TD, paddingLeft: 0 }}>{ENGINE_LABELS[engine]}</td>
            <td style={TD}>{formatPct(mentionedPct)}</td>
            <td style={TD}>{formatPct(before)}</td>
            <td style={TD}>{changeText(mentionedPct, before)}</td>
          </tr>
        );
      })}
    </Table>
  );
}

function Places({ gaps }: { gaps: NonNullable<ClientReportSite['gaps']> }) {
  return (
    <>
      <SubHeading>Top places</SubHeading>
      {gaps.top.length === 0 ? (
        <p style={EMPTY}>{COPY.gapsEmpty}</p>
      ) : (
        <Table head={['Place', 'What to do', 'Answers']}>
          {gaps.top.map((p) => (
            <tr key={p.placeKey} style={ROW}>
              <td style={{ ...TD, paddingLeft: 0, fontWeight: 600, wordBreak: 'break-word' }}>
                {p.title || p.host || COPY.kindLabel[p.kind]}
                {p.title && p.host && <div style={{ ...MUTED, fontWeight: 400 }}>{p.host}</div>}
              </td>
              <td style={TD}>{COPY.kindLabel[p.kind]}</td>
              <td style={TD}>{p.answers}</td>
            </tr>
          ))}
        </Table>
      )}

      <SubHeading>Plans</SubHeading>
      {gaps.plans.length === 0 ? (
        <p style={EMPTY}>No plan was made in this period.</p>
      ) : (
        <Table head={['Plan', 'Status', COPY.proveTitle]}>
          {gaps.plans.map((plan, i) => {
            const text = proveText(plan.kind, plan.prove);
            const share = proveShareText(plan.prove);
            return (
              <tr key={`${plan.title ?? plan.kind}-${i}`} style={ROW}>
                <td style={{ ...TD, paddingLeft: 0, fontWeight: 600, wordBreak: 'break-word' }}>
                  {plan.title ?? COPY.kindLabel[plan.kind]}
                </td>
                <td style={{ ...TD, whiteSpace: 'nowrap' }}>{STATUS_TEXT[plan.status]}</td>
                <td style={TD}>
                  {text ?? '-'}
                  {share && <div style={MUTED}>{share}</div>}
                </td>
              </tr>
            );
          })}
        </Table>
      )}
    </>
  );
}

function FixTable({
  rows,
  dateLabel,
}: {
  rows: { ruleId: string; label: string; primaryUrl: string | null; day: string }[];
  dateLabel: string;
}) {
  return (
    <Table head={['Fix', 'Page', dateLabel]}>
      {rows.map((r) => (
        <tr key={`${r.ruleId}-${r.day}-${r.primaryUrl ?? ''}`} style={ROW}>
          <td style={{ ...TD, paddingLeft: 0, fontWeight: 600 }}>{r.label}</td>
          <td style={{ ...TD, wordBreak: 'break-all' }}>
            {r.primaryUrl ? urlLabel(r.primaryUrl) : 'Whole site'}
          </td>
          <td style={{ ...TD, whiteSpace: 'nowrap' }}>{shortDay(r.day)}</td>
        </tr>
      ))}
    </Table>
  );
}

function Fixes({ fixes }: { fixes: ClientReportSite['fixes'] }) {
  return (
    <>
      <SubHeading>{`Verified in the last ${CLIENT_REPORT_DAYS} days`}</SubHeading>
      {fixes.verified.length === 0 ? (
        <p style={EMPTY}>{`No fix was verified in the last ${CLIENT_REPORT_DAYS} days.`}</p>
      ) : (
        <FixTable
          dateLabel="Verified on"
          rows={fixes.verified.map((f) => ({ ...f, day: f.date }))}
        />
      )}
      <SubHeading>Open regressions</SubHeading>
      {fixes.regressions.length === 0 ? (
        <p style={EMPTY}>No open regressions.</p>
      ) : (
        <>
          <p style={{ ...MUTED, margin: '0 0 8px 0' }}>Fixed before, broken again.</p>
          <FixTable
            dateLabel="Broken on"
            rows={fixes.regressions.map((f) => ({ ...f, day: f.regressedAt }))}
          />
        </>
      )}
    </>
  );
}

export function ClientSiteSection({ site }: { site: ClientReportSite }) {
  const branding = usePrintBranding();
  const name = site.displayName?.trim() || site.hostname;

  return (
    <section
      data-site-section={site.domainId}
      className="print-section-break"
      style={{ padding: '40px' }}
    >
      <h2
        style={{
          fontSize: '22px',
          fontWeight: 700,
          color: '#0f172a',
          margin: '0 0 4px 0',
          wordBreak: 'break-word',
        }}
      >
        {name}
      </h2>
      {name !== site.hostname && <div style={{ ...MUTED, fontSize: '13px' }}>{site.hostname}</div>}
      <div
        style={{ height: '3px', width: '48px', background: branding.accent, margin: '8px 0 0 0' }}
      />

      {site.visibility ? (
        <Part title="AI visibility">
          <Visibility visibility={site.visibility} />
        </Part>
      ) : (
        <Part title="AI visibility">
          <p style={EMPTY}>AI visibility is not tracked for this site.</p>
        </Part>
      )}
      {site.gaps && (
        <Part title={COPY.gapsTitle}>
          <Places gaps={site.gaps} />
        </Part>
      )}
      <Part title="Fixes">
        <Fixes fixes={site.fixes} />
      </Part>
    </section>
  );
}
