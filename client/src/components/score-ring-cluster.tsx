/**
 * The score hero shared by the single-URL report and the domain Site Health
 * Report: one large ring for the overall score, the colour legend, then a row
 * of smaller rings and an optional count badge.
 *
 * Sub-items take an optional onClick. The single-URL report passes
 * scroll-to-section handlers; the domain report has no section anchors and
 * passes none, so those items render as static text rather than as buttons that
 * do nothing.
 */
import { CircularProgress } from '@/components/ui/circular-progress';
import { CloudPageLink } from '@/components/cloud-only';

export interface RingItem {
  key: string;
  label: string;
  /** 0-100. */
  value: number;
  onClick?: () => void;
  testId?: string;
}

export interface CountBadgeItem {
  label: string;
  count: number;
  total: number;
  /** Appended to the label, e.g. ' +3' for bonus points. */
  suffix?: string;
  onClick?: () => void;
  testId?: string;
}

export interface ScoreRingClusterProps {
  overall: number;
  overallHeading?: React.ReactNode;
  items: RingItem[];
  badge?: CountBadgeItem | null;
  showLegend?: boolean;
}

function SubItem({
  onClick,
  testId,
  children,
}: {
  onClick?: () => void;
  testId?: string;
  children: React.ReactNode;
}) {
  const base = 'flex-1 min-w-[6.5rem] text-center p-4 rounded-xl bg-slate-50/50';
  if (!onClick) {
    return (
      <div className={base} data-testid={testId}>
        {children}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${base} hover:bg-slate-50 transition-colors cursor-pointer group`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

export function ScoreRingCluster({
  overall,
  overallHeading,
  items,
  badge,
  showLegend = true,
}: ScoreRingClusterProps) {
  return (
    <div className="flex flex-col">
      {overallHeading && (
        <h3 className="text-xl font-semibold text-slate-900 mb-6">{overallHeading}</h3>
      )}
      <div className="text-center">
        <div className="flex justify-center mb-6">
          <CircularProgress
            value={overall}
            label={String(Math.round(overall))}
            size="xl"
            showLabel={false}
          />
        </div>
        {showLegend && (
          <div className="flex justify-center mt-6 mb-6">
            <div className="flex flex-wrap justify-center items-center gap-x-6 gap-y-2 text-xs">
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full bg-red-500"></div>
                <span className="text-slate-500 whitespace-nowrap">0-49</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full bg-amber-500"></div>
                <span className="text-slate-500 whitespace-nowrap">50-84</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                <span className="text-slate-500 whitespace-nowrap">85-100</span>
              </div>
            </div>
          </div>
        )}
        <CloudPageLink
          href="/how-the-score-works"
          className="text-sm text-slate-600 underline underline-offset-4 decoration-slate-300 transition-colors hover:text-slate-900 hover:decoration-slate-500"
        >
          How the score works
        </CloudPageLink>
      </div>

      <div className="mt-8 pt-8 border-t border-slate-100">
        {/* Wraps on a phone: at 320 px the third card was cut off by the card edge. */}
        <div className="flex flex-wrap justify-center sm:justify-between items-center gap-3 sm:gap-6">
          {items.map((item) => (
            <SubItem key={item.key} onClick={item.onClick} testId={item.testId}>
              <CircularProgress value={item.value} label="" size="sm" showLabel={false} />
              <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                {item.label}
              </p>
            </SubItem>
          ))}
          {badge && (
            <SubItem onClick={badge.onClick} testId={badge.testId}>
              <div className="w-12 h-12 mx-auto rounded-full bg-violet-100 flex items-center justify-center">
                <span className="text-sm font-bold text-violet-700">
                  {badge.count}/{badge.total}
                </span>
              </div>
              <p className="mt-3 text-sm font-medium text-slate-700 group-hover:text-primary transition-colors">
                {badge.label}
                {badge.suffix}
              </p>
            </SubItem>
          )}
        </div>
      </div>
    </div>
  );
}
