import { useState, useRef, useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, Check, AlertTriangle, X, HelpCircle } from "lucide-react";
import { cn } from "@/lib/utils";

interface CollapsibleMetricProps {
  status: 'pass' | 'average' | 'fail';
  name: string;
  rawValue?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
  onHelpClick?: () => void;
}

const statusConfig: Record<'pass' | 'average' | 'fail', { className: string; label: string; icon: typeof Check }> = {
  pass: { className: "bg-emerald-100 text-emerald-700", label: "Pass", icon: Check },
  average: { className: "bg-amber-100 text-amber-700", label: "Warn", icon: AlertTriangle },
  fail: { className: "bg-red-100 text-red-700", label: "Fail", icon: X },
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
  onHelpClick,
}: CollapsibleMetricProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState(0);

  useEffect(() => {
    if (contentRef.current) {
      setContentHeight(contentRef.current.scrollHeight);
    }
  }, [isOpen, children]);

  const config = statusConfig[status];

  return (
    <div className="border-b border-slate-100 last:border-b-0">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center gap-2 py-3 px-5 sm:px-6 hover:bg-slate-50/50 transition-colors cursor-pointer group"
      >
        {/* Status badge */}
        <div className="flex-shrink-0 flex justify-start" style={{ minWidth: '70px' }}>
          <Badge
            variant="secondary"
            className={cn("text-xs font-medium inline-flex items-center gap-1", config.className)}
          >
            <config.icon className="w-3 h-3" strokeWidth={2.5} />
            {config.label}
          </Badge>
        </div>

        {/* Metric name + raw value together */}
        <span className="flex-1 text-sm text-slate-800 text-left truncate">
          {name}{rawValue && <><span className="text-slate-400 mx-1.5">–</span><span className="text-slate-800">{rawValue}</span></>}
        </span>

        {/* Help icon */}
        {onHelpClick && (
          <button
            onClick={(e) => { e.stopPropagation(); onHelpClick(); }}
            className="flex-shrink-0 p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
            aria-label={`Learn more about ${name}`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Chevron — down when collapsed, up when expanded */}
        <ChevronDown
          className={cn(
            "w-4 h-4 flex-shrink-0 text-slate-400 transition-transform duration-200",
            isOpen && "rotate-180"
          )}
        />
      </button>

      {/* Expandable content */}
      <div
        className="overflow-hidden transition-[max-height] duration-300 ease-in-out"
        style={{ maxHeight: isOpen ? `${contentHeight + 16}px` : '0px' }}
      >
        <div ref={contentRef} className="pl-[94px] pr-5 sm:pr-6 pb-4">
          {children}
        </div>
      </div>
    </div>
  );
}
