/**
 * A site in the app: `/dashboard/domains/:id/:part`. This file picks the part.
 * The public page of a shared report is another page (`/domains/:id`).
 */
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { AiBotsSection } from '@/components/ai-bots/ai-bots-section';
import { AiVisibilitySection } from '@/components/ai-visibility/ai-visibility-section';
import { AppPage } from '@/components/app-page';
import { DomainVerificationModal } from '@/components/domain-verification-modal';
import { RedirectKeepQuery } from '@/components/redirect-keep-query';
import { GoogleSearchSection } from '@/components/search-console/google-search-section';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useHiddenSiteParts } from '@/hooks/use-hidden-site-parts';
import { openSitePart, sitePartLabel } from '@/lib/app-nav';
import { siteIdIn, sitePath, type SitePart } from '@/lib/app-paths';
import NotFound from '@/pages/not-found';
import { AgentReadinessPart } from './agent-readiness';
import { IssuesPart } from './issues';
import { Overview } from './overview';
import { PagesPart } from './pages';
import { SettingsPart } from './settings';
import { SiteFrame } from './site-frame';
import { DomainNotFound, SiteLoadError } from './site-not-found';
import { useSite, type ReadySite } from './use-site';

/**
 * The layout has two routes for a site, with a part and without one. The page stays
 * in place between them, and wouter then keeps the `:part` of the address before.
 * So the part comes from the address, as in the sidebar.
 */
export default function SitePage() {
  const [location] = useLocation();
  const id = siteIdIn(location);
  const part = openSitePart(location);
  if (!id || !part) return <NotFound />;
  // The key gives another site its own dialogs and its own state.
  return <Site key={id} id={id} part={part} />;
}

function Site({ id, part }: { id: string; part: SitePart }) {
  const hiddenParts = useHiddenSiteParts(id);
  const site = useSite(id, { pages: part === 'overview' || part === 'pages' });
  const [verifying, setVerifying] = useState(false);
  const search = useSearch();

  if (part !== 'overview' && hiddenParts.has(part)) return <RedirectKeepQuery to={sitePath(id)} />;
  // Cloudflare comes back to the address of the site, and the bots show the result.
  const fromCloudflare = part === 'overview' && new URLSearchParams(search).has('cf');
  if (fromCloudflare && !hiddenParts.has('bots')) {
    return <RedirectKeepQuery to={sitePath(id, 'bots')} />;
  }

  if (site.state === 'loading') {
    return (
      <AppPage title={sitePartLabel(part)}>
        <p className="text-sm text-slate-600">Loading...</p>
      </AppPage>
    );
  }
  if (site.state === 'error') return <SiteLoadError onRetry={site.retry} />;
  if (site.state !== 'ready') {
    return <DomainNotFound signedOut={site.state === 'signed-out'} returnTo={sitePath(id, part)} />;
  }
  if (!site.isOwner) return <RedirectKeepQuery to={`/domains/${id}`} />;

  const onVerify = () => setVerifying(true);
  return (
    <>
      <SiteFrame part={part} site={site} onVerify={onVerify}>
        <PartContent part={part} site={site} hiddenParts={hiddenParts} onVerify={onVerify} />
      </SiteFrame>
      {verifying && (
        <DomainVerificationModal
          domain={site.domain}
          open={verifying}
          onClose={() => setVerifying(false)}
        />
      )}
    </>
  );
}

interface PartContentProps {
  part: SitePart;
  site: ReadySite;
  hiddenParts: ReadonlySet<SitePart>;
  onVerify: () => void;
}

function PartContent({ part, site, hiddenParts, onVerify }: PartContentProps): ReactNode {
  const { domain, report } = site;
  const { id, hostname } = domain;
  switch (part) {
    case 'overview':
      return <Overview site={site} hiddenParts={hiddenParts} />;
    case 'visibility':
      return (
        <AiVisibilitySection
          domainId={id}
          hostname={hostname}
          verified={domain.verificationStatus === 'verified'}
        />
      );
    case 'search':
      return <GoogleSearchSection domainId={id} hostname={hostname} />;
    case 'bots':
      return (
        <AiBotsSection
          domainId={id}
          hostname={hostname}
          issuesHref={report ? sitePath(id, 'issues') : undefined}
          onVerify={onVerify}
        />
      );
    case 'issues':
      return report ? <IssuesPart siteId={id} report={report} /> : <NoReport site={site} />;
    case 'pages':
      return report ? <PagesPart site={site} /> : <NoReport site={site} />;
    case 'agent-readiness':
      return report ? <AgentReadinessPart report={report} /> : <NoReport site={site} />;
    case 'settings':
      return <SettingsPart domain={domain} onVerify={onVerify} />;
  }
}

/** For a part that shows the result of a site scan, before the first complete one. */
function NoReport({ site: { domain, running } }: { site: ReadySite }) {
  if (running) {
    return (
      <Card className="p-6 text-slate-600">This page fills when the site scan is complete.</Card>
    );
  }
  return (
    <Card className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-6">
      <p className="text-slate-600">Run a site scan to see this.</p>
      <Button asChild variant="outline">
        <Link href={sitePath(domain.id)}>Open Overview</Link>
      </Button>
    </Card>
  );
}
