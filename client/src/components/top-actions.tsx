import { useState } from 'react';
import { useLocation } from 'wouter';
import { useFixPlan, useStartTargetedAnalysis } from '../hooks/use-domains';
import type { FixPlanAction } from '../lib/api-domains';
import { ChevronDown, ChevronUp } from 'lucide-react';

const TOP_COUNT = 5;

const TIER_STYLES: Record<FixPlanAction['impactTier'], string> = {
  high: 'bg-red-50 text-red-700 border-red-200',
  medium: 'bg-amber-50 text-amber-700 border-amber-200',
  low: 'bg-gray-50 text-gray-600 border-gray-200',
};

interface TopActionsProps {
  siteAnalysisId: string;
  domainId: string;
  watermark?: string | null;
}

function ActionCard({
  action,
  rank,
  onVerify,
  verifyPending,
}: {
  action: FixPlanAction;
  rank: number;
  onVerify: (urls: string[]) => void;
  verifyPending: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border border-gray-200 rounded-2xl bg-white">
      <button
        className="w-full flex items-center gap-3 p-4 text-left"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="text-lg font-semibold text-gray-400 w-6 shrink-0">{rank}</span>
        <span className="flex-1 min-w-0 font-medium text-gray-900 truncate">{action.title}</span>
        <span
          className={`text-xs font-medium px-2 py-0.5 rounded-full border ${TIER_STYLES[action.impactTier]}`}
        >
          {action.impactTier} impact
        </span>
        {open ? (
          <ChevronUp className="h-4 w-4 text-gray-400 shrink-0" />
        ) : (
          <ChevronDown className="h-4 w-4 text-gray-400 shrink-0" />
        )}
      </button>
      {open && (
        <div className="px-4 pb-4 sm:pl-[3.25rem]">
          <p className="text-sm text-gray-600">{action.problem}</p>
          <p className="text-sm text-gray-900 mt-2">{action.fix}</p>
          {action.verifyUrls.length > 0 && (
            <button
              className="mt-3 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg px-3 py-1.5 disabled:opacity-50"
              disabled={verifyPending}
              onClick={() => onVerify(action.verifyUrls)}
            >
              {verifyPending ? 'Re-scanning...' : `Verify fix (${action.verifyUrls.length} pages)`}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function TopActions({ siteAnalysisId, domainId, watermark }: TopActionsProps) {
  const { data, isLoading } = useFixPlan(siteAnalysisId, watermark);
  const { mutate: rescan, isPending } = useStartTargetedAnalysis(domainId);
  const [, navigate] = useLocation();

  if (isLoading) {
    return <div className="text-sm text-gray-500 py-4">Building your fix plan...</div>;
  }
  const actions = data?.fixPlan.actions.slice(0, TOP_COUNT) ?? [];
  if (actions.length === 0) {
    return (
      <div className="border border-emerald-200 bg-emerald-50 rounded-2xl p-4 text-sm text-emerald-800">
        No outstanding actions. This site is in great shape.
      </div>
    );
  }

  return (
    <section aria-labelledby="top-actions-heading">
      <h2 id="top-actions-heading" className="text-lg font-semibold mb-3">
        Top actions
      </h2>
      <ol className="space-y-2">
        {actions.map((action, i) => (
          <ActionCard
            key={action.id}
            action={action}
            rank={i + 1}
            onVerify={(urls) =>
              rescan(urls, {
                onSuccess: (res) => {
                  navigate(`/domains/${domainId}/analyze?sa=${res.siteAnalysisId}`);
                },
              })
            }
            verifyPending={isPending}
          />
        ))}
      </ol>
    </section>
  );
}
