/**
 * One card for each part of the site, on Overview: a sentence and the way to it.
 * The cards use the queries of the parts, so a part that opens next has its
 * answer already. They fill after the first paint, because the report comes first.
 */
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { isCloudflareDisabled, useAiBots } from '@/hooks/use-ai-bots';
import {
  hasAiTracking,
  isUnavailable,
  useAiSnapshot,
  useAiVisibility,
} from '@/hooks/use-ai-visibility';
import { useAfterFirstPaint } from '@/hooks/use-after-first-paint';
import { useAuth } from '@/hooks/use-auth';
import {
  isNotConfigured,
  useSearchConsoleConnections,
  useSearchConsoleSummary,
} from '@/hooks/use-search-console';
import { Card } from '@/components/ui/card';
import { aiBotAccess, COPY as BOTS } from '@/lib/ai-bots';
import { COPY as VISIBILITY } from '@/lib/ai-visibility';
import { sitePartLabel } from '@/lib/app-nav';
import { SITE_PARTS, sitePath, type SitePart } from '@/lib/app-paths';
import { COPY as SEARCH } from '@/lib/search-console';
import {
  agentSentence,
  botsSentence,
  issuesSentence,
  NOT_CONFIGURED,
  NOT_CONNECTED,
  pagesSentence,
  searchSentence,
  snapshotSentence,
  visibilitySentence,
} from './part-sentences';
import { useReportIssues, type ReadySite } from './use-site';

type SummaryPart = Exclude<SitePart, 'overview' | 'settings'>;
interface SentenceProps {
  site: ReadySite;
}

const LOADING = 'Loading...';

function TrackingSentence({ site: { domain } }: SentenceProps) {
  const { data, error } = useAiVisibility(domain.id, '12w', true);
  if (data) return visibilitySentence(data, domain.verificationStatus === 'verified');
  if (error) return isUnavailable(error) ? NOT_CONFIGURED : VISIBILITY.loadError;
  return LOADING;
}

function SnapshotSentence({ site: { domain } }: SentenceProps) {
  // Never ask here: the request uses the one free snapshot of the account.
  return snapshotSentence(useAiSnapshot(domain.id, false).data);
}

function VisibilitySentence({ site }: SentenceProps) {
  const { user, isAdmin } = useAuth();
  return hasAiTracking(user, isAdmin) ? (
    <TrackingSentence site={site} />
  ) : (
    <SnapshotSentence site={site} />
  );
}

function SearchSentence({ site: { domain } }: SentenceProps) {
  const connections = useSearchConsoleConnections();
  const connected = (connections.data?.length ?? 0) > 0;
  const { data, error } = useSearchConsoleSummary(domain.id, connected);
  if (data) return searchSentence(data);
  const failure = connections.error ?? error;
  if (failure) return isNotConfigured(failure) ? NOT_CONFIGURED : SEARCH.loadError;
  return connections.data && !connected ? NOT_CONNECTED : LOADING;
}

function VisitsSentence({ site: { domain } }: SentenceProps) {
  const { data, error } = useAiBots(domain.id, true, false);
  if (data) return botsSentence(data);
  if (error) return isCloudflareDisabled(error) ? NOT_CONFIGURED : BOTS.loadError;
  return LOADING;
}

function BotsSentence({ site }: SentenceProps) {
  const { user, isAdmin, account } = useAuth();
  if (aiBotAccess({ user, isAdmin, account }) === 'full') return <VisitsSentence site={site} />;
  return `${BOTS.upgradeTitle}.`;
}

const fromScan = ({ running }: ReadySite) =>
  running ? 'The site scan is not complete yet.' : 'Scan the site to see this.';

function IssuesSentence({ site }: SentenceProps) {
  const { report } = site;
  const { issues, failed } = useReportIssues(report);
  if (!report) return fromScan(site);
  if (issues) return issuesSentence(issues);
  return failed ? 'Could not load the issues.' : LOADING;
}

function PagesSentence({ site }: SentenceProps) {
  if (!site.report) return fromScan(site);
  if (site.pages) return pagesSentence(site.pages);
  return site.pagesFailed ? 'Could not load the pages.' : LOADING;
}

function AgentSentence({ site }: SentenceProps) {
  return site.report ? agentSentence(site.report) : fromScan(site);
}

const SENTENCES: Record<SummaryPart, (props: SentenceProps) => ReactNode> = {
  visibility: VisibilitySentence,
  search: SearchSentence,
  bots: BotsSentence,
  issues: IssuesSentence,
  pages: PagesSentence,
  'agent-readiness': AgentSentence,
};

const isSummaryPart = (part: SitePart): part is SummaryPart => part in SENTENCES;

function SummaryCard({ part, site, ready }: SentenceProps & { part: SummaryPart; ready: boolean }) {
  const Sentence = SENTENCES[part];
  const label = sitePartLabel(part);
  return (
    <Card className="flex flex-col p-5" data-testid={`summary-${part}`}>
      <h3 className="text-sm font-semibold text-slate-600">{label}</h3>
      {/* Two lines high from the start, so the cards do not jump when the answers come. */}
      <p className="mt-1 min-h-[3.5rem] flex-1 text-lg font-semibold leading-7 text-slate-900 [overflow-wrap:anywhere]">
        {ready ? <Sentence site={site} /> : LOADING}
      </p>
      <Link
        href={sitePath(site.domain.id, part)}
        className="mt-2 inline-flex items-center self-start text-sm font-medium max-md:min-h-11"
      >
        Open {label}
      </Link>
    </Card>
  );
}

interface PartSummariesProps {
  site: ReadySite;
  hiddenParts: ReadonlySet<SitePart>;
}

export function PartSummaries({ site, hiddenParts }: PartSummariesProps) {
  const ready = useAfterFirstPaint(true);
  const shown = SITE_PARTS.filter(isSummaryPart).filter((part) => !hiddenParts.has(part));
  return (
    <section aria-labelledby="part-summaries-heading" className="mt-8 first:mt-0">
      <h2 id="part-summaries-heading" className="mb-3 text-lg font-semibold">
        The parts of this site
      </h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((part) => (
          <SummaryCard key={part} part={part} site={site} ready={ready} />
        ))}
      </div>
    </section>
  );
}
