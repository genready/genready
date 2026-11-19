import QRCode from 'react-qr-code';
import { usePrintBranding } from '../branding-context';
import { getReadinessDescription } from '@shared/scoring';
import { scoreBand, type ScoreBand } from '@shared/scoreBands';

const COVER_COLOR: Record<ScoreBand, { color: string; bg: string }> = {
  pass: { color: '#10b981', bg: '#ecfdf5' },
  fair: { color: '#f59e0b', bg: '#fffbeb' },
  fail: { color: '#ef4444', bg: '#fef2f2' },
};

interface PrintCoverProps {
  url: string;
  jobId: string;
  score: number;
  createdAt?: string | Date | null;
  /**
   * Where the QR code should point, relative to the app root.
   *
   * Defaults to `/report/:jobId` for the single-page report, which is the
   * only interactive page that id resolves to. The Site Health Report has
   * no interactive page keyed by its analysis id - the closest existing
   * page is the domain dashboard - so SiteReportDocument passes that path
   * explicitly rather than pointing the QR at a route that 404s.
   */
  reportPath?: string;
  /** The cover heading. The site report passes "Site Health Report". */
  title?: string;
}

export function PrintCover({
  url,
  jobId,
  score,
  createdAt,
  reportPath,
  title = 'AI Readiness Report',
}: PrintCoverProps) {
  const branding = usePrintBranding();

  const dateStr = createdAt
    ? new Date(createdAt).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });

  const baseUrl = import.meta.env.VITE_APP_URL || 'https://genready.ai';
  const reportUrl = `${baseUrl}${reportPath ?? `/report/${jobId}`}`;

  // The number, the colour and the verdict all read the rounded score.
  const shownScore = Math.round(score);
  const { color: scoreColor, bg: scoreBg } = COVER_COLOR[scoreBand(score)];
  // Same verdict words as the web report, so a score never reads two ways.
  const scoreLabel = getReadinessDescription(score).text;

  let domain = url;
  try {
    domain = new URL(url).hostname;
  } catch {}

  return (
    <div
      style={{
        pageBreakAfter: 'always',
        breakAfter: 'page',
        // Must stay under the printable area (paper height minus PDF margins);
        // 100vh here overflows onto a spill page and produces a blank sheet.
        minHeight: '230mm',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '60px 40px',
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        color: '#1e293b',
        position: 'relative',
      }}
    >
      {/* Top decoration line */}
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

      {/* Logo / Wordmark */}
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

      {/* Tagline */}
      {branding.tagline && (
        <div
          style={{
            fontSize: '14px',
            color: '#94a3b8',
            letterSpacing: '1px',
            marginBottom: '64px',
          }}
        >
          {branding.tagline}
        </div>
      )}
      {!branding.tagline && <div style={{ marginBottom: '64px' }} />}

      {/* Title */}
      <h1
        style={{
          fontSize: '36px',
          fontWeight: 700,
          color: '#0f172a',
          margin: '0 0 12px 0',
          textAlign: 'center',
        }}
      >
        {title}
      </h1>

      {/* URL */}
      <div
        style={{
          fontSize: '18px',
          color: '#475569',
          marginBottom: '8px',
          textAlign: 'center',
          wordBreak: 'break-all',
        }}
      >
        {domain}
      </div>

      {/* Date */}
      <div
        style={{
          fontSize: '14px',
          color: '#94a3b8',
          marginBottom: '56px',
        }}
      >
        {dateStr}
      </div>

      {/* Prepared-for line */}
      {branding.clientName && (
        <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '24px' }}>
          {`Prepared by ${branding.preparedByName} for ${branding.clientName}`}
        </div>
      )}

      {/* Score - hero element */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          marginBottom: '56px',
        }}
      >
        <div
          style={{
            width: '180px',
            height: '180px',
            borderRadius: '50%',
            background: scoreBg,
            border: `6px solid ${scoreColor}`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              fontSize: '64px',
              fontWeight: 800,
              color: scoreColor,
              lineHeight: 1,
            }}
          >
            {shownScore}
          </div>
          <div
            style={{
              fontSize: '14px',
              fontWeight: 600,
              color: scoreColor,
              marginTop: '4px',
              textTransform: 'uppercase',
              letterSpacing: '1px',
            }}
          >
            / 100
          </div>
        </div>
        <div
          style={{
            marginTop: '16px',
            fontSize: '18px',
            fontWeight: 600,
            color: scoreColor,
          }}
        >
          {scoreLabel}
        </div>
      </div>

      {/* Spacer */}
      <div style={{ flex: 1 }} />

      {/* QR link + credit */}
      {branding.showQr && (
        <>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <div
              style={{
                padding: '8px',
                background: 'white',
                borderRadius: '8px',
                border: '1px solid #e2e8f0',
              }}
            >
              <QRCode value={reportUrl} size={110} level="M" />
            </div>
            <div
              style={{
                fontSize: '11px',
                color: '#94a3b8',
                marginTop: '10px',
                textAlign: 'center',
              }}
            >
              Scan to view interactive report
            </div>
          </div>
        </>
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
