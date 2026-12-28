import { useSearch } from 'wouter';
import { AppPage } from '@/components/app-page';
import { SiteAnalysisRunnerPanel } from '@/components/site-analysis-runner-panel';
import { useAuth } from '@/hooks/use-auth';
import { getSiteAnalysisPageCap } from '@shared/plans';

export default function SiteAnalysisProgressPage() {
  const searchString = useSearch();
  const saId = new URLSearchParams(searchString).get('sa') ?? undefined;
  const { user } = useAuth();
  const planCap = getSiteAnalysisPageCap(user?.plan);

  return (
    <AppPage title="Site scan">
      {saId ? (
        <SiteAnalysisRunnerPanel siteAnalysisId={saId} planCap={planCap} />
      ) : (
        <div className="py-8 text-sm text-gray-500">Missing site scan id.</div>
      )}
    </AppPage>
  );
}
