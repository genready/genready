import {
  isCheckError,
  NO_ROBOTS_TXT,
  robotsBlocks,
  type AiAccessMapResult,
  type BotAccess,
  type CheckError,
} from '@shared/siteChecks';
import { MissingCheck } from '@/components/missing-check';
import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';

function BotList({ bots, badge }: { bots: BotAccess[]; badge: string }) {
  return (
    <ul className="space-y-1.5">
      {bots.map((bot) => (
        <li key={bot.bot} className="text-sm flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-slate-900">{bot.bot}</span>
          {(bot.fullyBlocked
            ? ['entire site']
            : bot.blockedSections.map((s) => `${s.section} (${s.affectedPages})`)
          ).map((where) => (
            <span key={where} className={`text-xs px-1.5 py-0.5 rounded ${badge}`}>
              {where}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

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
export function AiAccessMap({
  check,
  readOnly = false,
}: {
  check: AiAccessMapResult | CheckError | undefined;
  /** A reader of a shared report: the pages are not theirs. */
  readOnly?: boolean;
}) {
  const resolved = check && !isCheckError(check) ? check : null;
  const firewallBlocked = check?.firewallBlockedPages ?? 0;
  const blocks = resolved && robotsBlocks(resolved);
  const searchBlocked = blocks?.search.pages ?? 0;
  const training = blocks?.training.bots ?? [];

  return (
    <div className="border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden bg-white p-5 sm:p-6">
      <h3 className="font-semibold text-slate-900">AI crawler access</h3>
      <p className="text-xs text-slate-500 mt-1">
        Whether AI crawlers are allowed in. Whether they can read the page once there is part of the
        Crawlability score.
      </p>

      {!check && <MissingCheck readOnly={readOnly} className="mt-3" />}
      {/* A firewall stops the crawler before robots.txt is ever read, so
          it leads regardless of what the rules say. */}
      {firewallBlocked > 0 && (
        <div className="mt-3 flex items-start gap-2 text-sm text-red-700">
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
      {check && isCheckError(check) && (
        <p className="text-sm text-slate-500 mt-3">Check could not be completed on this run.</p>
      )}

      {resolved && (
        <div className="mt-3 space-y-3">
          {blocks && searchBlocked > 0 && (
            <div>
              <div className="flex items-center gap-2 text-sm text-red-700 mb-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                robots.txt blocks {searchBlocked} {searchBlocked === 1 ? 'page' : 'pages'} for at
                least one AI search bot
              </div>
              <BotList
                bots={blocks.search.bots}
                badge="bg-red-50 text-red-700 border border-red-200"
              />
            </div>
          )}

          {/* No robots.txt is not a verified pass - there are simply no rules
              to check, which is a weaker statement and should read like one. */}
          {firewallBlocked === 0 && searchBlocked === 0 && !resolved.robotsFound && (
            <div className="flex items-start gap-2 text-sm text-slate-600">
              <ShieldQuestion className="h-4 w-4 mt-0.5 shrink-0 text-slate-400" />
              <span>{NO_ROBOTS_TXT}</span>
            </div>
          )}

          {firewallBlocked === 0 && searchBlocked === 0 && resolved.robotsFound && (
            <div className="flex items-start gap-2 text-sm text-emerald-700">
              <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                robots.txt allows every AI {training.length > 0 ? 'search bot' : 'crawler'} we check
                on every analyzed page, and no firewall turned them away.
              </span>
            </div>
          )}

          {training.length > 0 && (
            <div>
              <p className="text-sm text-slate-600 mb-2">
                robots.txt keeps these crawlers out. That is a choice about AI training. It does not
                stop AI search from citing {readOnly ? 'the pages of this site' : 'your pages'}.
              </p>
              <BotList bots={training} badge="bg-slate-50 text-slate-600 border border-slate-200" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
