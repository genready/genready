/**
 * "Google Search" of a site (pages/site): the 28-day Google AI totals, then the
 * daily chart (paid) or an upgrade card (free), then the pages with traffic and
 * open issues.
 *
 * The free plan never requests the daily series. Owner-only: the routes
 * answer 404 for a domain that is not the caller's, so the page does not
 * render this for a link viewer.
 */
import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { hasFeature } from '@shared/plans';
import { Button } from '@/components/ui/button';
import { SectionCard } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import {
  isDisabled,
  isNotConfigured,
  useSearchConsoleConnections,
  useSearchConsoleSummary,
} from '@/hooks/use-search-console';
import { sitePath } from '@/lib/app-paths';
import { COPY, formatCount, propertyNote, startGoogleConnect } from '@/lib/search-console';
import type { SearchConsoleSummary } from '@shared/searchConsoleTypes';
import { ConnectButton, NotConfiguredText } from './connections-panel';
import { AiTrendChart } from './ai-trend-chart';
import { SearchConsoleUpgradeCard } from './search-console-upgrade-card';
import { SearchConsolePagesTable } from './search-console-pages-table';

interface GoogleSearchSectionProps {
  domainId: string;
  hostname: string;
}

/** The h1 of the page (pages/site/site-frame.tsx). */
export const HEADING_ID = 'google-search-heading';

function Shell({ children }: { children: ReactNode }) {
  return <SectionCard headingId={HEADING_ID}>{children}</SectionCard>;
}

function Message({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-6">
      <p className="text-sm text-slate-600">{children}</p>
      {action}
    </div>
  );
}

function Totals({ summary, hostname }: { summary: SearchConsoleSummary; hostname: string }) {
  const ai = summary.ai ?? { clicks: 0, impressions: 0 };
  const notes = propertyNote(summary, hostname);
  return (
    <div className="px-5 pt-5 sm:px-6 sm:pt-6">
      <p className="text-slate-600">
        Google AI answers, last 28 days:{' '}
        <span className="text-2xl font-semibold tabular-nums text-slate-900">
          {formatCount(ai.impressions)}
        </span>{' '}
        impressions,{' '}
        <span className="text-2xl font-semibold tabular-nums text-slate-900">
          {formatCount(ai.clicks)}
        </span>{' '}
        clicks
      </p>
      {notes.map((n) => (
        <p key={n} className="mt-1 text-xs text-slate-500">
          {n}
        </p>
      ))}
    </div>
  );
}

/** Nothing at all from Google. Web traffic on pages without open issues is still data. */
function hasNoData(summary: SearchConsoleSummary): boolean {
  const ai = summary.ai ?? { clicks: 0, impressions: 0 };
  return (
    ai.clicks === 0 &&
    ai.impressions === 0 &&
    (summary.pages ?? []).length === 0 &&
    summary.hasWebTraffic !== true
  );
}

export function GoogleSearchSection({ domainId, hostname }: GoogleSearchSectionProps) {
  const { user, isAdmin, account } = useAuth();
  const isMember = account?.role === 'member';
  const paid = isAdmin || hasFeature(user?.plan ?? null, 'searchConsole.history');
  const connections = useSearchConsoleConnections();
  const connected = (connections.data?.length ?? 0) > 0;
  const summaryQuery = useSearchConsoleSummary(domainId, connected);

  // Switched off on the server (SEARCH_CONSOLE_ENABLED): no section at all.
  if (isDisabled(connections.error) || isDisabled(summaryQuery.error)) return null;

  if (connections.isLoading || (connected && summaryQuery.isLoading)) {
    return (
      <Shell>
        <Message>Loading Google data...</Message>
      </Shell>
    );
  }

  const error = connections.error ?? summaryQuery.error;
  if (error) {
    return (
      <Shell>
        <Message>{isNotConfigured(error) ? <NotConfiguredText /> : COPY.loadError}</Message>
      </Shell>
    );
  }

  if (!connected) {
    return (
      <Shell>
        <Message action={isMember ? undefined : <ConnectButton />}>
          {isMember ? (
            <>
              Google Search Console is not connected, so there is no Google data for {hostname}.{' '}
              {COPY.ownerOnly}
            </>
          ) : (
            <>
              Connect Google Search Console to see how often Google shows {hostname} in AI answers
              and which pages with open issues get traffic. {COPY.consentHint}
            </>
          )}
        </Message>
      </Shell>
    );
  }

  const summary = summaryQuery.data;
  if (!summary || summary.status === 'error') {
    return (
      <Shell>
        <Message>{COPY.loadError}</Message>
      </Shell>
    );
  }
  if (summary.status === 'no_property') {
    return (
      <Shell>
        <Message>{COPY.noProperty}</Message>
      </Shell>
    );
  }
  if (summary.status === 'revoked') {
    return (
      <Shell>
        <Message
          action={
            isMember ? undefined : (
              <Button
                type="button"
                onClick={startGoogleConnect}
                aria-label="Reconnect Google Search Console"
              >
                <RefreshCw aria-hidden />
                Reconnect
              </Button>
            )
          }
        >
          Google access for {summary.property ?? 'this property'} ended.{' '}
          {isMember ? COPY.ownerOnly : `Reconnect to load the data again. ${COPY.consentHint}`}
        </Message>
      </Shell>
    );
  }

  const noData = hasNoData(summary);
  return (
    <Shell>
      {noData ? <Message>{COPY.noData}</Message> : <Totals summary={summary} hostname={hostname} />}
      <div className="px-5 py-5 sm:px-6">
        {paid ? (
          <AiTrendChart domainId={domainId} />
        ) : (
          <SearchConsoleUpgradeCard domainId={domainId} />
        )}
      </div>
      {!noData && (
        <div className="border-t border-slate-100 px-5 py-5 sm:px-6">
          <SearchConsolePagesTable
            pages={summary.pages ?? []}
            issuesHref={sitePath(domainId, 'issues')}
            noFindings={summary.noFindings === true}
          />
        </div>
      )}
    </Shell>
  );
}
