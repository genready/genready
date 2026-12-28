import { getScoreColor } from '@/lib/score-color';
import { cn } from '@/lib/utils';

interface ScoreBadgeProps {
  value: number | null | undefined;
  className?: string;
}

/** The score of a site or of a page in a list. */
export function ScoreBadge({ value, className }: ScoreBadgeProps) {
  const badge = 'min-w-8 shrink-0 rounded-md px-1.5 text-center text-xs font-semibold tabular-nums';
  if (value == null) {
    return (
      <span className={cn(badge, 'bg-slate-100 text-slate-600', className)}>
        <span className="sr-only">No score</span>
        <span aria-hidden="true">-</span>
      </span>
    );
  }
  return <span className={cn(badge, getScoreColor(value), className)}>{value}</span>;
}
