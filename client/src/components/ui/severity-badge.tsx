/**
 * Severity pill for domain issues, built to read as the same system as the
 * single-URL report's Pass / Warn / Fail pills.
 *
 * Same construction on purpose: the shared Badge, an icon at w-3 h-3 with
 * strokeWidth 2.5, the label beside it, one flat tint per state. Only the
 * vocabulary differs, and it has to. Those pills describe a check outcome, so
 * one of them can say Pass; every row in the issues list is already a
 * failure, so the scale here runs from Critical down to Low rather than
 * passing anything. Collapsing the four tiers into three would have made a
 * critical issue indistinguishable from a high one in a list sorted by
 * exactly that.
 */
import { Badge } from '@/components/ui/badge';
import { AlertTriangle, AlertOctagon, Info, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type IssueSeverity = 'critical' | 'high' | 'medium' | 'low';

const SEVERITY_CONFIG: Record<IssueSeverity, { className: string; label: string; icon: typeof X }> =
  {
    critical: { className: 'bg-red-100 text-red-700', label: 'Critical', icon: X },
    high: { className: 'bg-orange-100 text-orange-700', label: 'High', icon: AlertOctagon },
    medium: { className: 'bg-amber-100 text-amber-700', label: 'Medium', icon: AlertTriangle },
    low: { className: 'bg-slate-100 text-slate-700', label: 'Low', icon: Info },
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
    <Badge
      variant="secondary"
      className={cn(
        'text-xs font-medium inline-flex items-center gap-1',
        config.className,
        className,
      )}
      data-testid={`severity-${severity}`}
    >
      <config.icon className="w-3 h-3" strokeWidth={2.5} />
      {config.label}
    </Badge>
  );
}
