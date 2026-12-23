/**
 * One site of the client report, on its own page, in this order: AI readiness,
 * Issues found and the agency's work (the audit, the same words as the client
 * portal), then AI visibility per engine and the places and plans of the latest
 * week. A site with no tracking has the audit and one line that says so. Table
 * and heading styles follow the site report blocks (client/src/print/blocks).
 */
import type { ClientReportSite, PeriodShare } from '@shared/ee/clientReport';
import { COPY, ENGINE_LABELS, formatPct, formatRange } from '@/lib/ai-visibility';
import { usePrintBranding } from '@/print/branding-context';
import { changeText, proveShareText, proveText, STATUS_TEXT } from '../report-text';
import { AuditParts } from './ClientAuditParts';
import { EMPTY, MUTED, Part, ROW, SubHeading, Table, TD } from './print-parts';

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

      <AuditParts audit={site.audit} />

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
    </section>
  );
}
