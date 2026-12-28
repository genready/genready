/**
 * `/domains/:id`: the report of a site for people who do not own it. They only
 * read. The owner goes to the site in the app (pages/site/site-page.tsx).
 */
import { useParams } from 'wouter';
import { PageWidth } from '@/components/app-page';
import { DomainIdentityBar } from '@/components/domain-identity-bar';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { RedirectKeepQuery } from '@/components/redirect-keep-query';
import { ShareLinkButton } from '@/components/share-link-button';
import { HelpPanelProvider } from '@/components/ui/help-panel';
import { sitePath } from '@/lib/app-paths';
import { AgentReadinessPart } from './site/agent-readiness';
import { IssuesPart } from './site/issues';
import { FailedScan, SiteReportHeader, SiteScoreHistory } from './site/overview';
import { PagesPart } from './site/pages';
import { DomainNotFound, SiteLoadError } from './site/site-not-found';
import { useSite } from './site/use-site';

export default function DomainDashboardPage() {
  const { id = '' } = useParams<{ id: string }>();
  const site = useSite(id, { pages: true });

  if (site.state === 'loading') {
    return <div className="mx-auto max-w-page p-6 text-slate-600">Loading...</div>;
  }
  if (site.state === 'error') return <SiteLoadError onRetry={site.retry} />;
  if (site.state !== 'ready') {
    return <DomainNotFound signedOut={site.state === 'signed-out'} returnTo={`/domains/${id}`} />;
  }
  if (site.isOwner) return <RedirectKeepQuery to={sitePath(id)} />;

  const { domain, report } = site;
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <Header />
      <main className="flex-1">
        <PageWidth>
          <DomainIdentityBar
            title={domain.hostname}
            hostname={domain.hostname}
            verificationStatus={domain.verificationStatus}
            completedAt={report?.completedAt ?? null}
            running={site.running}
            actions={report && <ShareLinkButton title="Share site health report" label="Share" />}
          />
          {site.failed && <FailedScan site={site} />}
          {report && (
            <>
              <HelpPanelProvider>
                <SiteReportHeader site={site} />
              </HelpPanelProvider>
              <div className="mt-8 space-y-8">
                <IssuesPart siteId={domain.id} report={report} readOnly />
                <AgentReadinessPart report={report} />
                <PagesPart site={site} />
              </div>
              <SiteScoreHistory site={site} />
            </>
          )}
        </PageWidth>
      </main>
      <Footer />
    </div>
  );
}
