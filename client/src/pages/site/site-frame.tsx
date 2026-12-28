/**
 * The frame of every part of a site: the head with its actions, the notices
 * about the site, and one line about a scan that runs. The children keep their
 * place in every state of the site, so an open dialog in a part survives a scan
 * that starts, completes or fails.
 */
import { useEffect, type ReactNode } from 'react';
import { Link } from 'wouter';
import { Download, Loader2, ShieldAlert } from 'lucide-react';
import { HEADING_ID as BOTS_HEADING } from '@/components/ai-bots/ui';
import { HEADING_ID as VISIBILITY_HEADING } from '@/components/ai-visibility/ui';
import { PageWidth } from '@/components/app-page';
import { DomainIdentityBar } from '@/components/domain-identity-bar';
import { DomainPdfDownloadDialog } from '@/components/domain-pdf-download-dialog';
import { PausedSiteNotice } from '@/components/paused-sites-banner';
import { HEADING_ID as SEARCH_HEADING } from '@/components/search-console/google-search-section';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useSitePdf } from '@/hooks/use-site-pdf';
import type { SiteAnalysisSummary } from '@/lib/api-domains';
import { sitePartLabel } from '@/lib/app-nav';
import { sitePath, type SitePart } from '@/lib/app-paths';
import { siteRunActionLabel } from '@/lib/site-run-action';
import { ShareSiteButton } from './share-site';
import { includesSiteScans } from './site-plan';
import type { ReadySite } from './use-site';

/** The parts that are one section: the h1 names it, and gets the focus when a button goes away. */
const HEADING_IDS: Partial<Record<SitePart, string>> = {
  visibility: VISIBILITY_HEADING,
  search: SEARCH_HEADING,
  bots: BOTS_HEADING,
};

function usePartTitle(part: SitePart, hostname: string): void {
  useEffect(() => {
    const before = document.title;
    document.title = `${sitePartLabel(part)} - ${hostname} - GenReady`;
    return () => {
      document.title = before;
    };
  }, [part, hostname]);
}

function UnverifiedNotice({ onVerify }: { onVerify: () => void }) {
  return (
    <Alert variant="warning" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3">
      <ShieldAlert className="h-5 w-5" aria-hidden />
      {/* min-w lets the button drop below the text on a phone instead of
          squeezing the text into a one-word column. */}
      <div className="min-w-[12rem] flex-1 text-sm">
        <div className="font-semibold">This site is not verified</div>
        <div className="mt-0.5">
          Verify that you own this site with a DNS record, a meta tag or a file. Then page scans of
          this site join its history here, and no other account can claim it.
        </div>
      </div>
      <Button type="button" variant="outline" className="bg-white" onClick={onVerify}>
        Verify this site
      </Button>
    </Alert>
  );
}

/** What the scan does now, in one sentence, and the words of the link to it. */
function scanProgress(run: SiteAnalysisSummary): [text: string, link: string] {
  const see = 'See the progress';
  switch (run.status) {
    case 'awaiting_curation':
      return ['The site scan waits for you to choose the pages.', 'Choose the pages'];
    case 'discovering':
      return ['A site scan runs. It looks for the pages of this site.', see];
    case 'paused':
      return ['The site scan is paused.', 'Open the site scan'];
    default: {
      // A re-scan copies the other pages, so its numbers are not the progress.
      if (run.kind === 'rescan') return ['A re-scan of this site runs.', see];
      const done = Math.min(run.completedPages + run.failedPages, run.totalPages);
      return [`A site scan runs: ${done} of ${run.totalPages} pages.`, see];
    }
  }
}

function ScanLine({ siteId, run }: { siteId: string; run: SiteAnalysisSummary }) {
  const [text, link] = scanProgress(run);
  return (
    <Alert
      role="status"
      className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
      data-testid="site-scan-line"
    >
      <span>{text}</span>
      <Link
        href={sitePath(siteId)}
        className="inline-flex items-center font-medium max-md:min-h-11"
      >
        {link}
      </Link>
    </Alert>
  );
}

/** Null where the button would be a second main button, or would do nothing. */
function scanLabel(site: ReadySite, part: SitePart, planHasScans: boolean): string | null {
  const { latest, runRefusal, starting } = site;
  if (runRefusal) return null;
  // Before the first run, the card on Overview has the button.
  if (!latest && (part === 'overview' || !planHasScans)) return null;
  return siteRunActionLabel(latest?.status, starting);
}

interface SiteFrameProps {
  part: SitePart;
  site: ReadySite;
  onVerify: () => void;
  children: ReactNode;
}

export function SiteFrame({ part, site, onVerify, children }: SiteFrameProps) {
  const { domain, latest, report, running, paused } = site;
  const { user, isAdmin } = useAuth();
  const pdf = useSitePdf(domain, report?.id);
  usePartTitle(part, domain.hostname);
  const isOverview = part === 'overview';
  const unverified = domain.verificationStatus !== 'verified';

  return (
    <PageWidth>
      <DomainIdentityBar
        title={isOverview ? domain.hostname : sitePartLabel(part)}
        hostname={domain.hostname}
        headingId={HEADING_IDS[part]}
        verificationStatus={domain.verificationStatus}
        completedAt={report?.completedAt ?? null}
        running={running}
        onRerun={site.startScan}
        rerunLabel={scanLabel(site, part, includesSiteScans(user, isAdmin))}
        rerunDisabled={site.starting || running || paused}
        rerunVariant={isOverview ? 'default' : 'outline'}
        actions={
          <>
            {/* While a scan runs there is no report, but the owner can still stop the link. */}
            {(report || site.sharing.on) && (
              <ShareSiteButton siteId={domain.id} sharing={site.sharing} />
            )}
            {report && (
              <Button
                type="button"
                variant="outline"
                onClick={pdf.press}
                disabled={pdf.downloading}
                aria-label="Download PDF"
                data-testid="button-download-site-pdf"
              >
                {pdf.downloading ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <Download aria-hidden />
                )}
                PDF
              </Button>
            )}
          </>
        }
      />

      {paused && <PausedSiteNotice />}
      {/* The settings have a row for it. */}
      {unverified && part !== 'settings' && <UnverifiedNotice onVerify={onVerify} />}
      {!isOverview && running && latest && <ScanLine siteId={domain.id} run={latest} />}

      {children}

      <DomainPdfDownloadDialog
        open={pdf.dialogOpen}
        onOpenChange={pdf.setDialogOpen}
        domainId={domain.id}
        clientName={domain.clientName}
        client={domain.client}
        onDownload={pdf.download}
      />
    </PageWidth>
  );
}
