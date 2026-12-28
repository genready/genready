import { useState, useRef, useEffect, useId, Children, isValidElement } from 'react';
import { ChevronDown, Check, AlertTriangle, X } from 'lucide-react';
import { usePrintMode } from './print-mode';
import { cn } from '@/lib/utils';

export type MetricStatus = 'pass' | 'average' | 'fail';

/** Worst first. A report is read to find out what is broken, not to confirm what is not. */
const STATUS_RANK: Record<MetricStatus, number> = { fail: 0, average: 1, pass: 2 };

interface CollapsibleMetricProps {
  status: MetricStatus;
  name: string;
  rawValue?: string;
  /** A caveat shown after the raw value in amber, e.g. a header the check wants but did not find. */
  rawValueNote?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  /** Override the rendered status indicator (label/colour/icon) while keeping `status` for internal semantics. */
  badgeOverride?: StatusIndicator;
}

/**
 * The status used to render as a tinted pill with its label spelled out. A
 * filled block of colour carrying a word is heavier than the metric name
 * beside it, so a column of them read as the primary content and the metric
 * names as the annotation - backwards. Icon plus colour says the same three
 * things at a fraction of the weight; the label stays on for screen readers
 * and as the hover tooltip.
 */
type StatusIndicator = { label: string; className: string; icon: typeof Check };

const statusConfig: Record<MetricStatus, StatusIndicator> = {
  pass: { className: 'text-emerald-700', label: 'Pass', icon: Check },
  average: { className: 'text-amber-500', label: 'Warn', icon: AlertTriangle },
  fail: { className: 'text-red-600', label: 'Fail', icon: X },
};

/** Stable comparator over anything carrying a metric status: fail, then warn, then pass. */
export function byWorstFirst(a: { status: MetricStatus }, b: { status: MetricStatus }): number {
  return STATUS_RANK[a.status] - STATUS_RANK[b.status];
}

/**
 * Reorders CollapsibleMetric children worst-first, reading the status off each
 * child's props.
 *
 * Sections that build their rows from an array should sort the array instead -
 * it is plainer to follow. This exists for crawlability, whose ten rows are
 * written out one after another in JSX precisely because each one's expanded
 * body is bespoke; hoisting them into an array to sort them would have meant
 * ten closures' worth of churn for an ordering change. Array.prototype.sort is
 * stable, so rows keep their authored order within a status group, and
 * Children.toArray assigns keys so React reconciles the move rather than
 * remounting (an open row stays open when a rescan changes the order).
 */
export function SortedMetrics({ children }: { children: React.ReactNode }) {
  const items = Children.toArray(children).filter(isValidElement);
  const withStatus = items.map((child) => ({
    child,
    status: (child.props as { status?: MetricStatus }).status ?? 'pass',
  }));
  return <>{withStatus.sort(byWorstFirst).map((item) => item.child)}</>;
}

export function getMetricStatus(score: number): MetricStatus {
  if (score >= 8) return 'pass';
  if (score >= 4) return 'average';
  return 'fail';
}

export function CollapsibleMetric({
  status,
  name,
  rawValue,
  rawValueNote,
  children,
  defaultOpen = false,
  badgeOverride,
}: CollapsibleMetricProps) {
  const printMode = usePrintMode();
  const [open, setIsOpen] = useState(defaultOpen);
  // A PDF can't be clicked, so every row prints open.
  const isOpen = printMode || open;
  const contentRef = useRef<HTMLDivElement>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const regionId = useId();
  const [contentHeight, setContentHeight] = useState(0);

  useEffect(() => {
    if (contentRef.current) {
      setContentHeight(contentRef.current.scrollHeight);
    }
  }, [isOpen, children]);

  // A collapsed row is only clipped to zero height, so its links and buttons
  // would still take Tab stops. `inert` takes them out until the row opens.
  // Set from an effect: React 18 has no `inert` prop.
  useEffect(() => {
    if (regionRef.current) regionRef.current.inert = !isOpen;
  }, [isOpen]);

  const config = badgeOverride ?? statusConfig[status];

  return (
    <div className="border-b border-slate-100 last:border-b-0">
      <button
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-controls={regionId}
        className="w-full flex items-center gap-2 py-3 px-5 sm:px-6 hover:bg-slate-50/50 transition-colors cursor-pointer group"
      >
        {/* Status indicator */}
        <div
          className="flex-shrink-0 flex justify-start items-center"
          style={{ minWidth: '20px' }}
          title={config.label}
        >
          <config.icon className={cn('w-4 h-4', config.className)} strokeWidth={2.5} aria-hidden />
          <span className="sr-only">{config.label}</span>
        </div>

        {/* Metric name + raw value together */}
        <span className="flex-1 text-sm text-slate-800 text-left truncate">
          {name}
          {rawValue && (
            <>
              <span className="text-slate-400 mx-1.5">–</span>
              <span className="text-slate-800">{rawValue}</span>
              {rawValueNote && <span className="text-amber-700 ml-2">{rawValueNote}</span>}
            </>
          )}
        </span>

        {/* Chevron - down when collapsed, up when expanded */}
        {!printMode && (
          <ChevronDown
            className={cn(
              'w-4 h-4 flex-shrink-0 text-slate-400 transition-transform duration-200',
              isOpen && 'rotate-180',
            )}
          />
        )}
      </button>

      {/* Expandable content */}
      <div
        ref={regionRef}
        id={regionId}
        // In a hidden tab the row measures no height, and print would cut it.
        className={cn(
          'overflow-hidden transition-[max-height] duration-300 ease-in-out',
          isOpen && 'print:!max-h-none',
        )}
        style={{ maxHeight: printMode ? 'none' : isOpen ? `${contentHeight + 16}px` : '0px' }}
      >
        <div ref={contentRef} className="pl-[48px] pr-5 sm:pr-6 pb-4">
          {children}
        </div>
      </div>
    </div>
  );
}
