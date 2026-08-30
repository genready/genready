import { isCheckError, type AiAccessMapResult, type CheckError } from '@shared/siteChecks';
import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';

/**
 * What this card can and cannot tell you.
 *
 * It reports permission to crawl: what robots.txt allows, and whether a
 * firewall turned an AI bot away. It does not measure whether a crawler can
 * read the page once it arrives - JavaScript-only content, slow responses,
 * paywalls and noai tags all live in the Crawlability score instead. Saying
 * "all crawlers can reach every page" without that boundary is what let this
 * card read as a clean pass beside a crawlability score of 10.
 */
export function AiAccessMap({ check }: { check: AiAccessMapResult | CheckError | undefined }) {
  const resolved = check && !isCheckError(check) ? check : null;
  const firewallBlocked = resolved?.firewallBlockedPages ?? 0;
  const robotsBlocked = resolved?.totalBlockedPages ?? 0;

  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden bg-white p-5 sm:p-6">
      <h3 className="font-semibold text-slate-900">AI crawler access</h3>
      <p className="text-xs text-slate-500 mt-1">
        Whether AI crawlers are allowed in. Whether they can read the page once there is part of the
        Crawlability score.
      </p>

      {!check && (
        <p className="text-sm text-slate-500 mt-3">Run a new analysis to get this check.</p>
      )}
      {check && isCheckError(check) && (
        <p className="text-sm text-slate-500 mt-3">Check could not be completed on this run.</p>
      )}

      {resolved && (
        <div className="mt-3 space-y-3">
          {/* A firewall stops the crawler before robots.txt is ever read, so
              it leads regardless of what the rules say. */}
          {firewallBlocked > 0 && (
            <div className="flex items-start gap-2 text-sm text-red-700">
              <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                A firewall blocked AI crawlers on{' '}
                <span className="font-medium">
                  {firewallBlocked} {firewallBlocked === 1 ? 'page' : 'pages'}
                </span>
                . This caps those pages at 10 for crawlability, whatever robots.txt permits.
              </span>
            </div>
          )}

          {robotsBlocked > 0 && (
            <div>
              <div className="flex items-center gap-2 text-sm text-red-700 mb-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                robots.txt blocks {robotsBlocked} {robotsBlocked === 1 ? 'page' : 'pages'} for at
                least one AI crawler
              </div>
              <ul className="space-y-1.5">
                {resolved.bots.map((bot) => (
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

          {/* No robots.txt is not a verified pass - there are simply no rules
              to check, which is a weaker statement and should read like one. */}
          {firewallBlocked === 0 && robotsBlocked === 0 && !resolved.robotsFound && (
            <div className="flex items-start gap-2 text-sm text-slate-600">
              <ShieldQuestion className="h-4 w-4 mt-0.5 shrink-0 text-slate-400" />
              <span>
                No robots.txt found, so no rule blocks AI crawlers. Nothing was verified as allowed
                either.
              </span>
            </div>
          )}

          {firewallBlocked === 0 && robotsBlocked === 0 && resolved.robotsFound && (
            <div className="flex items-start gap-2 text-sm text-emerald-700">
              <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                robots.txt allows every AI crawler we check on every analyzed page, and no firewall
                turned them away.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
