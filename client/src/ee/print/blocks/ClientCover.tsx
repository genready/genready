/**
 * The cover of the client report: the agency wordmark, the client, the period
 * and one total line (sites, AI visibility, verified fixes). It reads the
 * branding slots like PrintCover does and never asks which variant it is in.
 * It has no QR code: the client report has no interactive page to scan to.
 */
import type { ClientReportData } from '@shared/ee/clientReport';
import { formatPct } from '@/lib/ai-visibility';
import { usePrintBranding } from '@/print/branding-context';
import { longDay, trendText } from '../report-text';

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

      {branding.wordmark.kind === 'logo' ? (
        <img
          src={branding.wordmark.src}
          alt={branding.footerLabel}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
          style={{
            maxHeight: '64px',
            maxWidth: '320px',
            objectFit: 'contain',
            marginBottom: '8px',
          }}
        />
      ) : (
        <div
          style={{
            fontSize: '32px',
            fontWeight: 800,
            letterSpacing: branding.wordmark.letterSpacing,
            color: branding.wordmark.color,
            marginBottom: '8px',
            textAlign: 'center',
          }}
        >
          {branding.wordmark.text}
        </div>
      )}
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
          maxWidth: '520px',
          display: 'flex',
          alignItems: 'flex-start',
          borderTop: `3px solid ${branding.accent}`,
          paddingTop: '28px',
        }}
      >
        <Stat value={String(totals.sites)} label={totals.sites === 1 ? 'Site' : 'Sites'} />
        <Stat
          value={formatPct(totals.visibility.current)}
          label="Named in AI answers"
          note={trendText(totals.visibility.current, totals.visibility.previous)}
          color={branding.accent}
        />
        <Stat value={String(totals.fixes)} label="Verified fixes" />
      </div>

      <div style={{ flex: 1 }} />
      <div style={{ fontSize: '13px', color: '#64748b', marginTop: '48px' }}>
        {`Prepared by ${branding.preparedByName}`}
      </div>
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
