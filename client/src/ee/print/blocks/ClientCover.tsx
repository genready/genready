/**
 * The cover of the client report: the agency wordmark, the client, the period
 * and the totals: sites, average AI readiness with its change, open issues,
 * AI visibility and the fixes of the last 28 days (COVER_FIXES_LABEL). It
 * reads the branding slots like PrintCover does and never asks which variant
 * it is in.
 * It has no QR code: the client report has no interactive page to scan to.
 */
import type { ClientReportData } from '@shared/ee/clientReport';
import { formatPct } from '@/lib/ai-visibility';
import { usePrintBranding } from '@/print/branding-context';
import { PrintWordmark } from '@/print/blocks/PrintWordmark';
import { COVER_FIXES_LABEL, longDay, scoreTrendText, trendText } from '../report-text';

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

function Stat({
  value,
  label,
  note,
  color,
}: {
  value: string;
  label: string;
  note?: string;
  color?: string;
}) {
  return (
    <div style={{ flex: 1, textAlign: 'center', padding: '0 20px' }}>
      <div style={{ fontSize: '40px', fontWeight: 800, lineHeight: 1, color: color ?? '#0f172a' }}>
        {value}
      </div>
      <div style={{ fontSize: '13px', fontWeight: 600, color: '#334155', marginTop: '8px' }}>
        {label}
      </div>
      {note && <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>{note}</div>}
    </div>
  );
}

export function ClientCover({ data }: { data: ClientReportData }) {
  const branding = usePrintBranding();
  const { totals } = data;

  return (
    <div
      style={{
        pageBreakAfter: 'always',
        breakAfter: 'page',
        // Under the printable area, as in PrintCover: 100vh would spill onto a blank sheet.
        minHeight: '230mm',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '60px 40px',
        fontFamily: FONT,
        color: '#1e293b',
        position: 'relative',
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '4px',
          background: branding.accent,
        }}
      />

      <PrintWordmark />
      {branding.tagline ? (
        <div
          style={{ fontSize: '14px', color: '#94a3b8', letterSpacing: '1px', marginBottom: '64px' }}
        >
          {branding.tagline}
        </div>
      ) : (
        <div style={{ marginBottom: '64px' }} />
      )}

      <h1
        style={{
          fontSize: '36px',
          fontWeight: 700,
          color: '#0f172a',
          margin: '0 0 12px 0',
          textAlign: 'center',
        }}
      >
        AI Visibility Report
      </h1>
      <div
        style={{
          fontSize: '22px',
          fontWeight: 600,
          color: '#475569',
          marginBottom: '8px',
          textAlign: 'center',
          wordBreak: 'break-word',
        }}
      >
        {data.clientName}
      </div>
      <div
        style={{ fontSize: '14px', color: '#94a3b8', marginBottom: '56px', textAlign: 'center' }}
      >
        {`${longDay(data.periodStart)} to ${longDay(data.periodEnd)}`}
      </div>

      <div
        style={{
          width: '100%',
          maxWidth: '560px',
          borderTop: `3px solid ${branding.accent}`,
          paddingTop: '28px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start' }}>
          <Stat value={String(totals.sites)} label={totals.sites === 1 ? 'Site' : 'Sites'} />
          <Stat
            value={totals.score.current === null ? '-' : String(totals.score.current)}
            label="AI readiness"
            note={scoreTrendText(totals.score)}
            color={branding.accent}
          />
          <Stat value={String(totals.openIssues)} label="Open issues" />
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-start', marginTop: '32px' }}>
          <Stat
            value={formatPct(totals.visibility.current)}
            label="Named in AI answers"
            note={trendText(totals.visibility.current, totals.visibility.previous)}
          />
          <Stat value={String(totals.fixes)} label={COVER_FIXES_LABEL} />
        </div>
      </div>

      <div style={{ flex: 1 }} />
      {branding.preparedByName && (
        <div style={{ fontSize: '13px', color: '#64748b', marginTop: '48px' }}>
          {`Prepared by ${branding.preparedByName}`}
        </div>
      )}
      {branding.creditLine && (
        <div
          style={{
            position: 'absolute',
            bottom: '24px',
            fontSize: '10px',
            color: '#cbd5e1',
            letterSpacing: '0.5px',
          }}
        >
          {branding.creditLine}
        </div>
      )}
    </div>
  );
}
