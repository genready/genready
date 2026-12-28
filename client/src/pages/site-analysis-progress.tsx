import { useSearch } from 'wouter';
import { SiteAnalysisRunnerPanel } from '../components/site-analysis-runner-panel';
import { useAuth } from '@/hooks/use-auth';
import { getSiteAnalysisPageCap } from '@shared/plans';

export default function SiteAnalysisProgressPage() {
  const searchString = useSearch();
  const saId = new URLSearchParams(searchString).get('sa') ?? undefined;
  const { user } = useAuth();
  const planCap = getSiteAnalysisPageCap(user?.plan);

  return (
    <div className="max-w-5xl mx-auto p-6">
      <h1 className="mb-4 text-2xl font-semibold text-slate-900">Site scan</h1>
      {saId ? (
        <SiteAnalysisRunnerPanel siteAnalysisId={saId} planCap={planCap} />
      ) : (
        <div className="py-8 text-sm text-gray-500">Missing site analysis id.</div>
      )}
    </div>
  );
}
