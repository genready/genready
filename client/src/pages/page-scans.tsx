import { AppPage } from '@/components/app-page';
import { CloudOnly } from '@/components/cloud-only';
import { ReportList } from '@/components/report-list';
import { SignupPromptDialog } from '@/components/signup-prompt-dialog';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { UpgradePromptDialog } from '@/components/upgrade-prompt-dialog';
import { UrlInputForm } from '@/components/url-input-form';
import { useAddSite } from '@/hooks/use-add-site';
import { useDomainsList } from '@/hooks/use-domains';
import { useScanLauncher } from '@/hooks/use-scan-launcher';
import { appReportPath } from '@/lib/app-paths';

/** Page scans: scan one page, and the reports of the pages that were scanned. */
export default function PageScansPage() {
  return (
    <AppPage title="Page scans" intro="Check how well AI search and AI agents can use one page.">
      <div className="space-y-8">
        <ScanForm />
        <FirstSiteCard />
        <ReportList hrefOf={appReportPath} />
      </div>
    </AppPage>
  );
}

function ScanForm() {
  const scan = useScanLauncher('page-scans');
  const { plan, reason, resetAt } = scan.upgradePromptData;
  return (
    <Card className="p-4 sm:p-6">
      <UrlInputForm
        inApp
        autoFocus
        onSubmit={(url) => void scan.handleAnalyze(url)}
        isLoading={scan.isAnalyzing}
        serverError={scan.analyzeError}
        onErrorClear={scan.clearError}
      />
      <SignupPromptDialog open={scan.showSignupPrompt} onOpenChange={scan.setShowSignupPrompt} />
      <UpgradePromptDialog
        open={scan.showUpgradePrompt}
        onOpenChange={scan.setShowUpgradePrompt}
        plan={plan}
        reason={reason}
        resetAt={resetAt}
      />
    </Card>
  );
}

/** Only for a person who has no site: what a site adds to single pages. */
function FirstSiteCard() {
  const { data } = useDomainsList();
  const { addSite, dialogs } = useAddSite();
  if (data?.domains.length !== 0) return dialogs;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="font-semibold text-slate-900">Scan a whole site</h2>
        <p className="mt-1 text-sm text-slate-600">
          Add your site to see the problems that repeat on many pages, and to follow its score.{' '}
          <CloudOnly>The scan of a whole site is part of the paid plans.</CloudOnly>
        </p>
      </div>
      <Button variant="outline" className="h-11 md:h-10" onClick={addSite}>
        Add a site
      </Button>
      {dialogs}
    </Card>
  );
}
