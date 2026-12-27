/**
 * The Site Health Report's summary card: overall score, verdict sentence, and
 * the delta vs the previous run. The section score table renders directly
 * beneath it on the same page (see PrintSectionScores).
 *
 * No letter grade: the report states scores and lets the reader judge them.
 *
 * The score ring keeps its score-derived red/amber/green regardless of
 * branding - it is the document's only at-a-glance pass/fail signal, and a
 * brand-blue ring would make a failing site read as healthy. The accent only
 * drives the rule under the heading and the delta chip's border.
 */
import { usePrintBranding } from '../branding-context';
import { scoreBand, type ScoreBand } from '@shared/scoreBands';
import { unscannedPagesText } from '@shared/scanResult';

interface PrintScoreCardProps {
  score: number;
  verdict: string;
  /** Points changed since the previous run; null on a first run. */
  delta: number | null;
  /** Pages of the run without a result. The score does not count them. */
  failedPages?: number;
}

const SCORE_COLOR: Record<ScoreBand, string> = {
  pass: '#10b981',
  fair: '#f59e0b',
  fail: '#ef4444',
};

function scoreColor(score: number): string {
  return SCORE_COLOR[scoreBand(score)];
}

function DeltaChip({ delta }: { delta: number | null }) {
  if (delta === null) {
    return <span style={{ fontSize: '14px', fontWeight: 600, color: '#64748b' }}>First run</span>;
  }
  const sign = delta > 0 ? '+' : '';
  const color = delta > 0 ? '#10b981' : delta < 0 ? '#ef4444' : '#64748b';
  const label = delta === 0 ? 'No change since previous run' : 'vs previous run';
  return (
    <span style={{ fontSize: '14px', fontWeight: 600, color }}>
      {delta === 0 ? label : `${sign}${delta} ${label}`}
    </span>
  );
}

export function PrintScoreCard({ score, verdict, delta, failedPages }: PrintScoreCardProps) {
  const branding = usePrintBranding();
  const color = scoreColor(score);
  const unscanned = unscannedPagesText(failedPages);

  return (
    <section className="print-section-break print-avoid-break" style={{ padding: '40px' }}>
      <h2
        style={{
          fontSize: '22px',
          fontWeight: 700,
          color: '#0f172a',
          margin: '0 0 8px 0',
        }}
      >
        Summary
      </h2>
      <div
        style={{ height: '3px', width: '48px', background: branding.accent, marginBottom: '32px' }}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: '32px' }}>
        <div
          style={{
            width: '120px',
            height: '120px',
            minWidth: '120px',
            borderRadius: '50%',
            border: `6px solid ${color}`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div style={{ fontSize: '40px', fontWeight: 800, color, lineHeight: 1 }}>
            {Math.round(score)}
          </div>
          <div style={{ fontSize: '12px', fontWeight: 600, color, marginTop: '2px' }}>/ 100</div>
        </div>

        <div>
          <p style={{ fontSize: '16px', color: '#334155', margin: '0 0 12px 0', lineHeight: 1.5 }}>
            {verdict}
          </p>
          <DeltaChip delta={delta} />
          {unscanned && (
            <p style={{ fontSize: '14px', color: '#475569', margin: '12px 0 0 0' }}>{unscanned}</p>
          )}
        </div>
      </div>
    </section>
  );
}
