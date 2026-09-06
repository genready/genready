import { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check, AlertTriangle, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CollapsibleMetricProps {
  status: 'pass' | 'average' | 'fail';
  name: string;
  rawValue?: string;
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

const statusConfig: Record<'pass' | 'average' | 'fail', StatusIndicator> = {
  pass: { className: 'text-emerald-600', label: 'Pass', icon: Check },
  average: { className: 'text-amber-500', label: 'Warn', icon: AlertTriangle },
  fail: { className: 'text-red-600', label: 'Fail', icon: X },
};

export function getMetricStatus(score: number): 'pass' | 'average' | 'fail' {
  if (score >= 8) return 'pass';
  if (score >= 4) return 'average';
  return 'fail';
}

export function CollapsibleMetric({
  status,
  name,
  rawValue,
  children,
  defaultOpen = false,
  badgeOverride,
}: CollapsibleMetricProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState(0);

  useEffect(() => {
    if (contentRef.current) {
      setContentHeight(contentRef.current.scrollHeight);
    }
  }, [isOpen, children]);

  const config = badgeOverride ?? statusConfig[status];

  return (
    <div className="border-b border-slate-100 last:border-b-0">
      <button
        onClick={() => setIsOpen(!isOpen)}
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
            </>
          )}
        </span>

        {/* Chevron - down when collapsed, up when expanded */}
        <ChevronDown
          className={cn(
            'w-4 h-4 flex-shrink-0 text-slate-400 transition-transform duration-200',
            isOpen && 'rotate-180',
          )}
        />
      </button>

      {/* Expandable content */}
      <div
        className="overflow-hidden transition-[max-height] duration-300 ease-in-out"
        style={{ maxHeight: isOpen ? `${contentHeight + 16}px` : '0px' }}
      >
        <div ref={contentRef} className="pl-[48px] pr-5 sm:pr-6 pb-4">
          {children}
        </div>
      </div>
    </div>
  );
}
