/** The one sentence of each part on Overview. No React here, so each rule is tested on its own. */
import type { AiBotView } from '@shared/aiBotTypes';
import type { AiVisibilityOverview, SnapshotView } from '@shared/aiVisibilityTypes';
import type { SearchConsoleSummary } from '@shared/searchConsoleTypes';
import { isCheckError } from '@shared/siteChecks';
import { COPY as BOTS, noVisitsText, oldEndOf, waitsInPause } from '@/lib/ai-bots';
import { COPY as VISIBILITY, headline, snapshotLine, statusLine } from '@/lib/ai-visibility';
import type { AggregatedIssue, SiteAnalysisPageRow, SiteAnalysisSummary } from '@/lib/api-domains';
import { groupIssues } from '@/lib/issue-groups';
import { COPY as SEARCH, formatCount, plural } from '@/lib/search-console';

export const NOT_CONNECTED = 'Not connected';

export function visibilitySentence(overview: AiVisibilityOverview, verified: boolean): string {
  if (overview.latestWeek) return headline(overview.latestWeek);
  if (!verified) return VISIBILITY.verifyFirst;
  if (overview.state === 'not_set_up') return 'Not set up';
  // The day of the next check says nothing before the first answers are there.
  if (overview.state === 'active') return VISIBILITY.firstAnswersSoon;
  return statusLine(overview, verified) ?? 'No answers yet.';
}

/** `view` is the snapshot that the part has loaded. Overview never asks for one. */
export function snapshotSentence(view: SnapshotView | undefined): string {
  if (view?.status === 'done') return snapshotLine(view.mentioned, view.answers);
  if (view?.status === 'queued' || view?.status === 'running') return VISIBILITY.snapshotQueued;
  return 'See how often AI answers name your brand.';
}

export function searchSentence(summary: SearchConsoleSummary): string {
  switch (summary.status) {
    case 'no_property':
      return SEARCH.noProperty;
    case 'revoked':
      return 'Google access ended.';
    case 'error':
      return SEARCH.loadError;
    default: {
      if (!summary.ai) return SEARCH.noData;
      const { impressions, clicks } = summary.ai;
      return `${plural(impressions, 'impression', 'impressions')} and ${plural(clicks, 'click', 'clicks')} in Google AI answers in the last 28 days.`;
    }
  }
}

export function botsSentence(view: AiBotView): string {
  if (view.accessLost) return 'Cloudflare access ended.';
  if (waitsInPause(view)) return BOTS.paused;
  switch (view.state) {
    case 'unverified':
      return BOTS.verifyFirst;
    case 'not_connected':
      return NOT_CONNECTED;
    case 'no_zone':
      return 'This site is not in your Cloudflare account.';
    case 'linking':
      return BOTS.linking;
    case 'loading':
      return BOTS.firstLoad;
    case 'load_failed':
      return BOTS.loadFailed;
    case 'no_traffic':
      return BOTS.noTraffic;
    case 'ok': {
      const refused = view.warnings.length;
      if (refused > 0) return refused === 1 ? '1 bot is refused.' : `${refused} bots are refused.`;
      const visits = view.groups
        .flatMap((group) => group.bots)
        .reduce((sum, bot) => sum + bot.read + bot.refused + bot.errors, 0);
      if (visits === 0) return view.historyLoading ? BOTS.firstLoad : noVisitsText(oldEndOf(view));
      // Old numbers are not the ones of the last 28 days.
      const when = oldEndOf(view) ? '' : ' in the last 28 days';
      return `${plural(visits, 'visit', 'visits')}${when}.`;
    }
  }
}

export function issuesSentence(issues: readonly AggregatedIssue[]): string {
  const first = groupIssues(issues)[0]?.issues[0];
  if (!first) return 'No issues found.';
  return `${plural(issues.length, 'issue', 'issues')}. First: ${first.metric}`;
}

export function pagesSentence(pages: readonly SiteAnalysisPageRow[]): string {
  const count = `${plural(pages.length, 'page', 'pages')} scanned.`;
  const scores = pages.flatMap(({ report }) => report?.finalScores?.overall ?? []);
  return scores.length > 0 ? `${count} Lowest score: ${Math.round(Math.min(...scores))}` : count;
}

export function agentSentence({ siteChecks }: SiteAnalysisSummary): string {
  const standards = siteChecks?.agentStandards;
  if (!standards || isCheckError(standards)) return 'Run a new site scan to get this check.';
  return `${formatCount(standards.detectedCount)} of ${formatCount(standards.totalCount)} standards found.`;
}
