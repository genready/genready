/**
 * `/domains/:id`: the report of a site for people who do not own it. They only
 * read, with or without an account. The owner goes to the site in the app
 * (site-page.tsx).
 */
import { useState, type ReactNode } from 'react';
import { useParams } from 'wouter';
import { PageWidth } from '@/components/app-page';
import { DomainIdentityBar } from '@/components/domain-identity-bar';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { RedirectKeepQuery } from '@/components/redirect-keep-query';
import { ShareLinkButton } from '@/components/share-link-button';
import { HelpPanelProvider } from '@/components/ui/help-panel';
import { sitePartLabel } from '@/lib/app-nav';
import { sitePath, type SitePart } from '@/lib/app-paths';
import { AgentReadinessPart } from './agent-readiness';
import { IssuesPart } from './issues';
import { FailedScan, SiteReportHeader, SiteScoreHistory } from './overview';
import { PagesPart } from './pages';
import { DomainNotFound, SiteLoadError } from './site-not-found';
import { useSite, type ReadySite, type SiteView } from './use-site';

export default function SharedSiteReport() {
  const { id = '' } = useParams<{ id: string }>();
  const site = useSite(id, { pages: true });
  // The site of the retry: the page stays in place when the id in the address changes.
  const [retriedId, setRetriedId] = useState('');
  // The first load has no public frame: an owner goes on to the app. A retry
  // comes from a page with the frame and keeps it.
  if (site.state === 'loading' && retriedId !== id) return <Loading />;
  if (site.state === 'ready' && site.isOwner) return <RedirectKeepQuery to={sitePath(id)} />;
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header />
      <main className="flex-1">
        <Content id={id} site={site} onRetry={() => setRetriedId(id)} />
      </main>
      <Footer />
    </div>
  );
}

function Loading() {
  return <p className="mx-auto max-w-page p-6 text-slate-600">Loading...</p>;
}

interface ContentProps {
  id: string;
  site: SiteView;
  /** Before the request is sent again. */
  onRetry: () => void;
}

function Content({ id, site, onRetry }: ContentProps) {
  switch (site.state) {
    case 'ready':
      return <Report site={site} />;
    case 'loading':
      return <Loading />;
    case 'error':
      return (
        <SiteLoadError
          onRetry={() => {
            onRetry();
            site.retry();
          }}
        />
      );
    default:
      // Not useSearch(): it decodes the query, and an encoded value would change.
      return (
        <DomainNotFound
          signedOut={site.state === 'signed-out'}
          returnTo={`/domains/${id}${window.location.search}`}
        />
      );
  }
}

function Report({ site }: { site: ReadySite }) {
  const { domain, report, failed, running } = site;
  return (
    <PageWidth>
      <DomainIdentityBar
        title={domain.hostname}
        hostname={domain.hostname}
        verificationStatus={domain.verificationStatus}
        completedAt={report?.completedAt ?? null}
        running={running}
        actions={report && <ShareLinkButton title="Share site health report" label="Share" />}
      />
      {failed && <FailedScan site={site} />}
      {report && <Parts site={site} />}
      {!report && !failed && (
        <p className="text-slate-600">
          {running
            ? 'A site scan runs. The report shows here when it is complete.'
            : 'This site has no report yet.'}
        </p>
      )}
    </PageWidth>
  );
}

/** The parts of the site in the app that a reader of the report may see. */
function Parts({ site }: { site: ReadySite }) {
  const { domain, report } = site;
  if (!report) return null;
  return (
    <div className="space-y-10">
      <Part part="overview">
        <HelpPanelProvider>
          <SiteReportHeader site={site} />
        </HelpPanelProvider>
        <SiteScoreHistory site={site} readOnly />
      </Part>
      <Part part="issues">
        <IssuesPart siteId={domain.id} report={report} readOnly />
      </Part>
      <Part part="pages">
        <PagesPart site={site} readOnly />
      </Part>
      <Part part="agent-readiness">
        <AgentReadinessPart report={report} readOnly />
      </Part>
    </div>
  );
}

function Part({ part, children }: { part: SitePart; children: ReactNode }) {
  const headingId = `part-${part}`;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-4 text-xl font-bold tracking-tight text-slate-900">
        {sitePartLabel(part)}
      </h2>
      {children}
    </section>
  );
}
