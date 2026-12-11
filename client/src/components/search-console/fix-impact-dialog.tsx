/**
 * The before and after of the fixes verified on one day: Google AI answers
 * and web search, 28 days before the fix and up to 28 days after it. Each
 * fix loads on its own, so one slow page does not hold up the others.
 */
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { isPlanRequired, useFixImpact } from '@/hooks/use-search-console';
import {
  COPY,
  daysAfterText,
  fixReasonText,
  formatDay,
  formatRuleName,
  pagePath,
  plural,
  propertyNote,
} from '@/lib/search-console';
import type { FixImpact, FixMarker, Totals } from '@shared/searchConsoleTypes';

interface FixImpactDialogProps {
  domainId: string;
  /** The marker day to show. Null keeps the dialog closed. */
  marker: FixMarker | null;
  onOpenChange: (open: boolean) => void;
}

type Fix = FixMarker['fixes'][number];

function totalsText(t: Totals | null): string {
  if (!t) return 'Not available';
  return `${plural(t.clicks, 'click', 'clicks')}, ${plural(t.impressions, 'impression', 'impressions')}`;
}

function ImpactTable({ impact }: { impact: FixImpact }) {
  const rows = [
    { label: 'Google AI answers', before: impact.before.ai, after: impact.after.ai },
    { label: 'Web search', before: impact.before.web, after: impact.after.web },
  ];
  return (
    <table className="mt-2 w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-slate-500">
          <th scope="col" className="py-1 pr-3 font-medium">
            <span className="sr-only">Source</span>
          </th>
          <th scope="col" className="py-1 pr-3 font-medium">
            Before (28 days)
          </th>
          <th scope="col" className="py-1 font-medium">
            After ({plural(impact.daysAfter, 'day', 'days')})
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className="border-t border-slate-100 align-top">
            <th scope="row" className="py-1.5 pr-3 text-left font-medium text-slate-700">
              {r.label}
            </th>
            <td className="py-1.5 pr-3 tabular-nums text-slate-600">{totalsText(r.before)}</td>
            <td className="py-1.5 tabular-nums font-medium text-slate-900">
              {totalsText(r.after)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ImpactBody({ domainId, fix }: { domainId: string; fix: Fix }) {
  const { data, error, isLoading } = useFixImpact(domainId, fix.findingId);
  if (isLoading) return <p className="mt-2 text-sm text-slate-500">Loading...</p>;
  if (isPlanRequired(error)) {
    return (
      <p className="mt-2 text-sm text-slate-600">
        The before and after of each fix is part of the paid plans.
      </p>
    );
  }
  if (error || !data || data.status === 'error') {
    return <p className="mt-2 text-sm text-slate-600">{COPY.loadError}</p>;
  }
  const reason = fixReasonText(data.reason);
  if (data.status === 'not_available') {
    return (
      <div className="mt-2 text-sm text-slate-600">
        <p>{COPY.notAvailable}</p>
        {reason && <p className="mt-0.5 text-slate-500">{reason}</p>}
      </div>
    );
  }
  const soFar = daysAfterText(data.daysAfter);
  // The same note the 28-day totals show for a filtered property.
  const notes = propertyNote(
    { property: data.property, aiScopeWholeProperty: data.aiScopeWholeProperty },
    '',
  );
  return (
    <div>
      <ImpactTable impact={data} />
      {(reason || soFar || notes.length > 0) && (
        <div className="mt-1.5 space-y-0.5 text-xs text-slate-500">
          {soFar && <p>{soFar}</p>}
          {reason && <p>{reason}</p>}
          {notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </div>
      )}
    </div>
  );
}

export function FixImpactDialog({ domainId, marker, onOpenChange }: FixImpactDialogProps) {
  return (
    <Dialog open={marker !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        {marker && (
          <>
            <DialogHeader>
              <DialogTitle>Fixes verified on {formatDay(marker.date)}</DialogTitle>
              <DialogDescription>
                Google numbers for the 28 days before each fix and the days after it.
              </DialogDescription>
            </DialogHeader>
            <ul className="divide-y divide-slate-100">
              {marker.fixes.map((fix) => (
                <li key={fix.findingId} className="py-3 first:pt-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-medium text-slate-900">{formatRuleName(fix.ruleId)}</span>
                    <span
                      className="max-w-full truncate text-xs text-slate-500"
                      title={fix.primaryUrl ?? undefined}
                    >
                      {fix.primaryUrl ? pagePath(fix.primaryUrl) : 'Whole site'}
                    </span>
                  </div>
                  <ImpactBody domainId={domainId} fix={fix} />
                </li>
              ))}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
