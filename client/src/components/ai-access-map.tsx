import { isCheckError, type AiAccessMapResult, type CheckError } from '@shared/siteChecks';
import { ShieldAlert, ShieldCheck } from 'lucide-react';

export function AiAccessMap({ check }: { check: AiAccessMapResult | CheckError | undefined }) {
  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white p-5 sm:p-6">
      <h3 className="font-semibold text-slate-900">AI crawler access</h3>
      {!check && (
        <p className="text-sm text-slate-500 mt-2">Run a new analysis to get this check.</p>
      )}
      {check && isCheckError(check) && (
        <p className="text-sm text-slate-500 mt-2">Check could not be completed on this run.</p>
      )}
      {check && !isCheckError(check) && check.status === 'pass' && (
        <div className="mt-3 flex items-center gap-2 text-sm text-emerald-700">
          <ShieldCheck className="h-4 w-4" />
          All major AI crawlers can reach every analyzed page.
        </div>
      )}
      {check && !isCheckError(check) && check.status === 'fail' && (
        <div className="mt-3">
          <div className="flex items-center gap-2 text-sm text-red-700 mb-2">
            <ShieldAlert className="h-4 w-4" />
            {check.totalBlockedPages} pages blocked for at least one AI crawler
          </div>
          <ul className="space-y-1.5">
            {check.bots.map((bot) => (
              <li key={bot.bot} className="text-sm flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-slate-900">{bot.bot}</span>
                {bot.fullyBlocked ? (
                  <span className="text-xs px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                    entire site
                  </span>
                ) : (
                  bot.blockedSections.map((s) => (
                    <span
                      key={s.section}
                      className="text-xs px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200"
                    >
                      {s.section} ({s.affectedPages})
                    </span>
                  ))
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
