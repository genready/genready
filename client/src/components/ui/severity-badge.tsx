/**
 * Severity indicator for domain issues, built to read as the same system as
 * the single-URL report's Pass / Warn / Fail statuses.
 *
 * Same construction on purpose: lucide icons at w-4 h-4 with
 * strokeWidth 2.5, tinted rather than pilled, label carried by the tooltip
 * and the screen-reader text instead of set beside the icon. The pill went
 * because a tinted block spelling out "Critical" outweighed the metric name
 * it was qualifying, and a list of ten of them read as a wall of colour
 * rather than a ranked list.
 *
 * Four tiers map onto three icons: critical and high both fail, medium warns,
 * and low gets a muted info mark. Low used to borrow the report's green Pass
 * check, but everything in an issues list is by definition not passing, and
 * a green tick on a row that says "672 pages affected" read as a
 * contradiction. Grey keeps it last in the colour ranking without claiming
 * anything is fine. The list is sorted by severity, and a critical row still
 * does not look different from a high one. The `severity`
 * data-testid still carries the exact tier, and the tooltip and
 * screen-reader label still name it, so the distinction is available on
 * inspection rather than at a glance.
 */
import { AlertTriangle, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type IssueSeverity = 'critical' | 'high' | 'medium' | 'low';

const SEVERITY_RANK: Record<IssueSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Worst first, matching how the issues list itself is ordered server-side. */
export function bySeverity(a: { severity: IssueSeverity }, b: { severity: IssueSeverity }): number {
  return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
}

const SEVERITY_CONFIG: Record<
  IssueSeverity,
  { className: string; dotClassName: string; label: string; icon: typeof X }
> = {
  critical: { className: 'text-red-600', dotClassName: 'bg-red-600', label: 'Critical', icon: X },
  high: { className: 'text-red-600', dotClassName: 'bg-red-400', label: 'High', icon: X },
  medium: {
    className: 'text-amber-500',
    dotClassName: 'bg-amber-500',
    label: 'Medium',
    icon: AlertTriangle,
  },
  low: {
    className: 'text-slate-500',
    dotClassName: 'bg-slate-400',
    label: 'Low',
    icon: Info,
  },
};

export function SeverityBadge({
  severity,
  className,
}: {
  severity: IssueSeverity;
  className?: string;
}) {
  const config = SEVERITY_CONFIG[severity];
  return (
    <span
      className={cn('inline-flex items-center', className)}
      title={`${config.label} severity`}
      data-testid={`severity-${severity}`}
    >
      <config.icon className={cn('w-4 h-4', config.className)} strokeWidth={2.5} aria-hidden />
      <span className="sr-only">{config.label} severity</span>
    </span>
  );
}

/**
 * The badge's little sibling, for dense lists.
 *
 * A 16px icon beside a path in a 300px chip competes with the path for the
 * eye and costs a third of the chip's height in vertical padding; at 25 chips
 * that is the difference between a grid you scan and a grid you read. The dot
 * carries only rank, which is all a chip needs - the exact tier stays
 * available through the tooltip, the screen-reader label and the testid,
 * exactly as on the badge.
 *
 * It does resolve critical and high to different shades rather than
 * collapsing them the way the icon set does, because with no shape to carry
 * the distinction, colour is the only thing left.
 */
export function SeverityDot({
  severity,
  className,
}: {
  severity: IssueSeverity;
  className?: string;
}) {
  const config = SEVERITY_CONFIG[severity];
  return (
    <span
      className={cn('inline-flex items-center', className)}
      title={`${config.label} severity`}
      data-testid={`severity-${severity}`}
    >
      <span className={cn('h-2 w-2 rounded-full shrink-0', config.dotClassName)} aria-hidden />
      <span className="sr-only">{config.label} severity</span>
    </span>
  );
}
