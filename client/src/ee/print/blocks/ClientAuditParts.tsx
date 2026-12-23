/**
 * The audit of one site in the client report: AI readiness, Issues found and
 * the agency's work. The words are those of the client portal
 * (client/src/ee/components/client-audit.tsx), so the screen and the PDF never
 * say two things about the same site. Pure: the value comes from the server.
 */
import type { ReactNode } from 'react';
import type { Severity } from '@shared/findings/contract';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import {
  AUDIT_CATEGORIES,
  AUDIT_SEVERITIES,
  CATEGORY_LABELS,
  type SiteAuditSummary,
} from '@shared/ee/auditSummary';
import { plural } from '@/lib/search-console';
import { changeLine, SEVERITY_LABELS } from '@/ee/components/client-audit';
import { usePrintBranding } from '@/print/branding-context';
import { shortDay } from '../report-text';
import { EMPTY, MUTED, Part, ROW, SubHeading, Table, TD } from './print-parts';

/** The border of a severity mark. The name is always written: a gray print keeps the meaning. */
const SEVERITY_COLOR: Record<Severity, string> = {
  critical: '#be123c',
  high: '#c2410c',
  medium: '#b45309',
  low: '#64748b',
};

function Figure({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div style={{ flex: 1, minWidth: 0, breakInside: 'avoid', pageBreakInside: 'avoid' }}>
      <div style={{ fontSize: '12px', color: '#475569', marginBottom: '4px' }}>{label}</div>
      <div style={{ fontSize: '28px', fontWeight: 700, color: '#0f172a', lineHeight: 1.1 }}>
        {value}
      </div>
      {note}
    </div>
  );
}

function Readiness({ audit }: { audit: SiteAuditSummary }) {
  const { accent } = usePrintBranding();
  const { score } = audit;
  if (score === null) return <p style={EMPTY}>No scan yet.</p>;
  const change = changeLine(audit, shortDay);
  return (
    <div style={{ maxWidth: '240px' }}>
      <div style={{ fontSize: '12px', color: '#475569', marginBottom: '4px' }}>
        AI readiness score
      </div>
      <div>
        <span style={{ fontSize: '36px', fontWeight: 700, color: '#0f172a', lineHeight: 1 }}>
          {score}
        </span>
        <span style={{ fontSize: '13px', color: '#64748b', marginLeft: '4px' }}>of 100</span>
      </div>
      <div style={{ height: '6px', background: '#f1f5f9', borderRadius: '3px', marginTop: '10px' }}>
        <div
          style={{
            height: '6px',
            borderRadius: '3px',
            background: accent,
            width: `${Math.min(100, Math.max(0, score))}%`,
          }}
        />
      </div>
      {change && <div style={{ ...MUTED, fontSize: '13px', marginTop: '8px' }}>{change}</div>}
    </div>
  );
}

function Counts({
  title,
  items,
}: {
  title: string;
  items: { key: string; label: string; count: number }[];
}) {
  return (
    <div style={{ flex: 1, minWidth: 0, breakInside: 'avoid', pageBreakInside: 'avoid' }}>
      <div style={{ fontSize: '13px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
        {title}
      </div>
      {items.map((i) => (
        <div
          key={i.key}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            gap: '12px',
            fontSize: '13px',
            padding: '3px 0',
            borderBottom: '1px solid #e2e8f0',
          }}
        >
          <span style={{ color: '#475569' }}>{i.label}</span>
          <span style={{ fontWeight: 700, color: '#0f172a' }}>{i.count}</span>
        </div>
      ))}
    </div>
  );
}

function Issues({ audit }: { audit: SiteAuditSummary }) {
  if (audit.open === 0) return <p style={EMPTY}>No open issues.</p>;
  return (
    <>
      <p style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', margin: '0 0 12px 0' }}>
        {plural(audit.open, 'open issue', 'open issues')}
      </p>
      <div style={{ display: 'flex', gap: '32px' }}>
        <Counts
          title="By severity"
          items={AUDIT_SEVERITIES.map((s) => ({
            key: s,
            label: SEVERITY_LABELS[s],
            count: audit.bySeverity[s],
          }))}
        />
        <Counts
          title="By category"
          items={AUDIT_CATEGORIES.map((c) => ({
            key: c,
            label: CATEGORY_LABELS[c],
            count: audit.byCategory[c],
          }))}
        />
      </div>
      <SubHeading>Most important open issues</SubHeading>
      <Table head={['Issue', 'Pages', 'Category', 'Severity']}>
        {audit.topOpen.map((issue, i) => (
          <tr key={`${issue.ruleId}-${i}`} style={ROW}>
            <td style={{ ...TD, paddingLeft: 0, fontWeight: 600, wordBreak: 'break-word' }}>
              {issue.label}
            </td>
            <td style={{ ...TD, whiteSpace: 'nowrap' }}>{plural(issue.pages, 'page', 'pages')}</td>
            <td style={TD}>{CATEGORY_LABELS[issue.category]}</td>
            <td style={{ ...TD, whiteSpace: 'nowrap' }}>
              <span
                style={{
                  border: `1px solid ${SEVERITY_COLOR[issue.severity]}`,
                  color: SEVERITY_COLOR[issue.severity],
                  borderRadius: '3px',
                  padding: '1px 6px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                {SEVERITY_LABELS[issue.severity]}
              </span>
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function Work({ audit }: { audit: SiteAuditSummary }) {
  const { fixedInPeriod, fixedInPeriodTotal, fixedSinceStart, regressions, regressionsOpen } =
    audit;
  const more = fixedInPeriodTotal - fixedInPeriod.reduce((sum, f) => sum + f.pages, 0);
  return (
    <>
      <div style={{ display: 'flex', gap: '24px' }}>
        <Figure
          label={`Fixed in the last ${CLIENT_REPORT_DAYS} days`}
          value={String(fixedInPeriodTotal)}
        />
        <Figure label="Fixed since the start" value={String(fixedSinceStart)} />
        <Figure label="Open regressions" value={String(regressionsOpen)} />
      </div>
      {fixedInPeriod.length === 0 ? (
        <p style={{ ...EMPTY, marginTop: '16px' }}>
          {`No fixes checked in the last ${CLIENT_REPORT_DAYS} days.`}
        </p>
      ) : (
        <>
          <div style={{ marginTop: '16px' }}>
            <Table head={['Fix', 'Pages', 'Checked on']}>
              {fixedInPeriod.map((f) => (
                <tr key={f.ruleId} style={ROW}>
                  <td style={{ ...TD, paddingLeft: 0, fontWeight: 600, wordBreak: 'break-word' }}>
                    {f.label}
                  </td>
                  <td style={{ ...TD, whiteSpace: 'nowrap' }}>
                    {plural(f.pages, 'page', 'pages')}
                  </td>
                  <td style={{ ...TD, whiteSpace: 'nowrap' }}>{shortDay(f.date)}</td>
                </tr>
              ))}
            </Table>
          </div>
          {more > 0 && <p style={{ ...MUTED, margin: '8px 0 0 0' }}>{`and ${more} more pages`}</p>}
        </>
      )}
      {regressions.length > 0 && (
        <>
          <SubHeading>Regressions</SubHeading>
          <p style={{ ...MUTED, margin: '0 0 8px 0' }}>Fixed before, broken again.</p>
          <Table head={['Issue', 'Status']}>
            {regressions.map((r, i) => (
              <tr key={`${r.ruleId}-${i}`} style={ROW}>
                <td style={{ ...TD, paddingLeft: 0, fontWeight: 600, wordBreak: 'break-word' }}>
                  {r.label}
                </td>
                <td style={{ ...TD, whiteSpace: 'nowrap' }}>
                  {`Back since ${shortDay(r.regressedAt)}`}
                </td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </>
  );
}

/** The 3 audit parts of a site. They are there for a site with no scan and a site with no tracking. */
export function AuditParts({ audit }: { audit: SiteAuditSummary }) {
  return (
    <>
      <Part title="AI readiness" keepTogether>
        <Readiness audit={audit} />
      </Part>
      <Part title="Issues found" keepTogether>
        <Issues audit={audit} />
      </Part>
      <Part title="Agency's work" keepTogether>
        <Work audit={audit} />
      </Part>
    </>
  );
}
